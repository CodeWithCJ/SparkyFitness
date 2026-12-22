import {
  buildFoodUnitVariant,
  checkFoodUnitName,
  getFoodPortionUnit,
  macroCalorieMismatch,
  parseNamedFoodPortion,
  toStoredTotalCarbs,
} from '@workspace/shared';
import React, {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  View,
  Text,
  TouchableOpacity,
  ActivityIndicator,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  useWindowDimensions,
  type TextInputInstance,
} from 'react-native';
import { useCSSVariable } from 'uniwind';
import BottomSheetPicker from './BottomSheetPicker';
import Button from './ui/Button';
import EquivalentsSection from './EquivalentsSection';
import NamedFoodPortionsSection from './NamedFoodPortionsSection';
import type { EditableFoodPortion } from '../utils/namedFoodPortions';
import FormInput from './FormInput';
import MarkdownNotesField from './MarkdownNotesField';
import NutriScoreCategoryField from './NutriScoreCategoryField';
import Icon from './Icon';
import FoodUnitSelectorSheet from './FoodUnitSelectorSheet';
import FoodUnitAmountSheet from './FoodUnitAmountSheet';
import { typedUnitDraft } from '../hooks/useAddFoodUnit';
import { buildVariantFromFormData } from '../screens/foodForm/persistence';
import Switch from './ui/Switch';
import { useActiveAiServiceSetting } from '../hooks/useActiveAiServiceSetting';
import { useCustomNutrients } from '../hooks/useCustomNutrients';
import { usePreferences } from '../hooks/usePreferences';
import { useFoodLoggingPreferences } from '../hooks/useFoodLoggingPreferences';
import { useServerConnection } from '../hooks';
import { useUserAiConfigAllowed } from '../hooks/useUserAiConfigAllowed';
import { requestAiUnitConversion } from '../services/api/aiConversionApi';
import Toast from 'react-native-toast-message';
import type {
  EquivalentUnit,
  FoodUnitSelectionResult,
  FoodUnitVariant,
} from '../types/foodUnitVariants';
import { formatFoodFormNumber } from '../utils/foodDetails';
import { localizeFoodUnit } from '../utils/foodUnitLocalization';
import { SAVE_LABEL } from '../hooks/useScreenHeader';
import {
  FORM_DRAFT_UNIT_ID,
  NUMERIC_FOOD_FORM_FIELDS,
  NUMERIC_FOOD_FORM_FIELD_SET,
  NUTRITION_FIELDS,
  makeServingUnitSections,
  applyCompatibleDraftToFormState,
  applyVariantToFormState,
  applyVariantUnitToFormState,
  buildDisplayFormState,
  buildPreciseNumericValues,
  buildPreciseNumericValuesFromVariant,
  carbsForDisplayBasis,
  clampedTotalCarbsForDisplay,
  formatScaledInput,
  getScaledVariantNumericValue,
  isPositiveNumber,
  normalizeSelectedUnitSelection,
  scaleCompatibleDraftVariant,
  toPreciseFormString,
  totalCarbsForDisplayBasis,
  type FoodFormData,
  type NumericFoodFormField,
} from '../utils/foodFormState';
import { DECIMAL_INPUT_REGEX, parseDecimalInput } from '../utils/numericInput';
import { localizeAiEstimateQuality } from '../utils/foodPhotoEstimate';
import {
  labelScanToNutritionPatch,
  type NutritionLabelScan,
} from '../utils/labelScanFood';
import {
  CONFIDENCE_TONES,
  caloriesFromMacros,
  getConversionFactor,
  saltGramsToSodiumMg,
  shouldOfferAiConversion,
  sodiumMgToSaltGrams,
  type AiConfidence,
  type CarbDisplayBasis,
  type ConfidenceTone,
} from '@workspace/shared';
import { useEnergyUnit } from '../hooks/useEnergyUnit';
import { energyUnitLabel, roundedEnergy } from '../utils/energyUnit';
import { useEnergyInputText } from '../hooks/useEnergyInputText';

export type { FoodFormData };

export interface FoodFormRefreshPatch {
  revision: number;
  values: Partial<FoodFormData>;
}

export interface FoodFormSubmitMeta {
  /**
   * Stored total carbs when a clamped net display kept an unchanged total;
   * callers must use this instead of adding fiber to the clamped net value.
   */
  retainedTotalCarbs?: number;
}

export interface FoodFormProps {
  initialValues?: Partial<FoodFormData>;
  /**
   * Stored total carbs when `initialValues.carbs` is a clamped net display
   * derived from an unchanged total (fiber > total); clears on carbs/fiber/
   * serving edits like the retained total tracked during editing.
   */
  initialRetainedTotalCarbs?: number;
  /**
   * Carbohydrate basis of the values this form reads and submits. Defaults to
   * the account preference; callers whose values are already total
   * carbohydrates (such as the photo estimate review) pass 'total'.
   */
  carbDisplayBasis?: CarbDisplayBasis;
  /** Merge provider-refreshed values into the live draft without remounting. */
  refreshPatch?: FoodFormRefreshPatch | null;
  nutritionLabelScan?: NutritionLabelScan;
  onSubmit: (data: FoodFormData, meta?: FoodFormSubmitMeta) => void;
  submitRequestRef?: React.MutableRefObject<(() => void) | null>;
  onServingChange?: (
    servingSize: string,
    servingUnit: string,
    nutritionScaleRatio: number | null,
    preciseServingSize: number | null
  ) => void;
  onFiberChange?: (fiber: string, preciseFiber: number | null) => void;
  submitLabel?: string;
  isSubmitting?: boolean;
  /** Extra non-busy reason to block submission (for example a pending refresh). */
  submitDisabled?: boolean;
  hideSubmitButton?: boolean;
  /**
   * Show the food-level fields: the markdown notes and the Nutri-Score
   * category. Only the food create/edit modes own them; the
   * adjust-entry-nutrition mode edits one diary entry's numbers and must not
   * present the food's note or category as if they were editable there.
   */
  showNotes?: boolean;
  showAutoScaleNutrition?: boolean;
  initialAutoScaleNutritionEnabled?: boolean;
  unitSelector?: {
    variants: FoodUnitVariant[];
    selectedSelection?: FoodUnitSelectionResult | null;
    onUnitSelectionChange?: (
      selection: FoodUnitSelectionResult
    ) =>
      Promise<FoodUnitSelectionResult | void> | FoodUnitSelectionResult | void;
    /** Food id for the inline AI estimate path. Omit (or pass undefined) for
     *  unsaved foods — the sheet will then skip the persistent variant POST
     *  and emit the AI variant inline as a draft selection so the parent form
     *  can persist it only if the user later saves. */
    foodId?: string;
  };
  /**
   * When the user picks a new serving unit compatible with the current one
   * (e.g. g ↔ oz), convert the serving size value to keep the same quantity
   * expressed in the new unit. Incompatible swaps (g → cup) leave the value
   * alone — the user is relabeling, not converting.
   */
  convertServingSizeOnUnitChange?: boolean;
  equivalents?: {
    items: EquivalentUnit[];
    onChange: (next: EquivalentUnit[]) => void;
    disabled?: boolean;
  };
  portions?: {
    items: EditableFoodPortion[];
    onChange: (items: EditableFoodPortion[]) => void;
  };
  /** Saved photos of the food, offered by the notes toolbar's insert-photo picker. */
  noteImages?: readonly string[];
  headerChildren?: React.ReactNode;
  children?: React.ReactNode;
  /** Initial custom nutrient values (key = nutrient name, value = amount). */
  customNutrients?: Record<string, string | number> | null;
  /** Called whenever the user changes a custom nutrient value. */
  onCustomNutrientsChange?: (values: Record<string, number>) => void;
}

/** How the sodium field is typed: as the stored sodium (mg) or as the salt (g) printed on a label. */
type SodiumEntryUnit = 'sodium_mg' | 'salt_g';

// The sodium field shares a row with cholesterol, so its column is about
// (window - 44) / 2 dp wide (px-4 form padding, gap-3 between the columns).
// The unit picker beside the input takes ~95 dp, which leaves a 320 dp screen
// almost no room to read the number. Below this window width (scaled with the
// font size) the picker moves under the input, giving it the full column.
const SODIUM_PICKER_INLINE_MIN_WINDOW_WIDTH = 390;

// Picker value of the "Use typed name" row.
const NEW_UNIT_PREFIX = '__new-unit__:';

const androidSparkleStyle =
  Platform.OS === 'android'
    ? ({ transform: [{ scaleX: 0.86 }, { scaleY: 0.9 }] } as const)
    : undefined;

// Confidence tone colors for the inline post-estimate AI badge; mirrors the picker sheet.
type AiToneColors = Record<ConfidenceTone, string>;

type FieldRefName =
  | 'name'
  | 'brand'
  | 'servingSize'
  | 'calories'
  | 'protein'
  | 'fat'
  | 'carbs'
  | 'fiber'
  | 'saturatedFat'
  | 'transFat'
  | 'sodium'
  | 'sugars'
  | 'potassium'
  | 'cholesterol'
  | 'calcium'
  | 'iron'
  | 'vitaminA'
  | 'vitaminC'
  | 'caffeineMg'
  | 'waterMl'
  | 'alcoholG'
  | 'addedSugars';

/**
 * Scales a compatible-unit draft variant to the current serving size. Pure: it
 * returns the next form, the serving size it settled on and the precise
 * nutrition values (the form's unrounded numeric mirror) for the caller to
 * store once the render has committed.
 */
function resolveCompatibleDraft(
  previous: FoodFormData,
  variant: FoodUnitVariant,
  precise: Readonly<Partial<Record<NumericFoodFormField, number>>>,
  carbDisplayBasis: CarbDisplayBasis = 'total'
): {
  form: FoodFormData;
  servingSize: number;
  precise: Partial<Record<NumericFoodFormField, number>>;
  clampedNetCarbsTotal: number | null;
} {
  const currentServingSize =
    precise.servingSize ?? parseDecimalInput(previous.servingSize);
  const nextServingSize = isPositiveNumber(currentServingSize)
    ? currentServingSize
    : variant.serving_size;
  const scaledVariant = scaleCompatibleDraftVariant(variant, nextServingSize);
  const nextPrecise: Partial<Record<NumericFoodFormField, number>> = {
    ...precise,
  };
  NUTRITION_FIELDS.forEach((field) => {
    if (field === 'carbs') {
      nextPrecise.carbs = carbsForDisplayBasis(
        scaledVariant.carbs,
        scaledVariant.dietary_fiber,
        carbDisplayBasis
      );
      return;
    }
    nextPrecise[field as NumericFoodFormField] = getScaledVariantNumericValue(
      field as Exclude<NumericFoodFormField, 'servingSize'>,
      scaledVariant
    );
  });
  nextPrecise.servingSize = nextServingSize;
  return {
    form: applyCompatibleDraftToFormState(
      previous,
      variant,
      scaledVariant,
      carbDisplayBasis
    ),
    servingSize: nextServingSize,
    precise: nextPrecise,
    clampedNetCarbsTotal: clampedTotalCarbsForDisplay(
      scaledVariant.carbs,
      scaledVariant.dietary_fiber,
      carbDisplayBasis
    ),
  };
}

/** A typed number of grams, or null while the field is blank or unreadable. */
const macroGrams = (text: string): number | null => {
  if (text.trim() === '') return null;
  const value = parseDecimalInput(text);
  return Number.isFinite(value) ? value : null;
};

const FoodForm: React.FC<FoodFormProps> = ({
  initialValues,
  initialRetainedTotalCarbs,
  carbDisplayBasis: carbDisplayBasisProp,
  refreshPatch,
  nutritionLabelScan,
  onSubmit,
  submitRequestRef,
  onServingChange,
  onFiberChange,
  submitLabel,
  isSubmitting = false,
  submitDisabled = false,
  hideSubmitButton = false,
  showNotes = false,
  showAutoScaleNutrition = false,
  initialAutoScaleNutritionEnabled = false,
  unitSelector,
  convertServingSizeOnUnitChange = false,
  equivalents,
  portions,
  noteImages,
  headerChildren,
  children,
  customNutrients: customNutrientsProp,
  onCustomNutrientsChange,
}) => {
  const { t } = useTranslation();
  const energyUnit = useEnergyUnit();
  // A caller may reuse the canonical English SAVE_LABEL marker for the footer
  // submit button; localize it so it follows the active app language.
  const resolvedSubmitLabel =
    submitLabel && submitLabel !== SAVE_LABEL
      ? submitLabel
      : submitLabel === SAVE_LABEL
        ? t('common.save', 'Save')
        : t('foodForm.addFood', { defaultValue: 'Add Food' });
  const [form, setForm] = useState<FoodFormData>(() =>
    buildDisplayFormState(initialValues)
  );
  const nextServingKey = `${initialValues?.servingSize ?? ''}|${initialValues?.servingUnit ?? ''}`;
  const [syncedServingKey, setSyncedServingKey] = useState(nextServingKey);
  if (syncedServingKey !== nextServingKey) {
    setSyncedServingKey(nextServingKey);
    const nextUnit = initialValues?.servingUnit;
    const nextSize = initialValues?.servingSize;
    if (nextUnit && nextSize) {
      setForm((prev) => {
        const isUntouchedDefault =
          (prev.servingUnit === 'g' && prev.servingSize === '100') ||
          (prev.servingUnit === 'oz' && prev.servingSize === '1');
        if (!isUntouchedDefault) return prev;
        if (prev.servingUnit === nextUnit && prev.servingSize === nextSize) {
          return prev;
        }
        return { ...prev, servingSize: nextSize, servingUnit: nextUnit };
      });
    }
  }
  const [showMoreNutrients, setShowMoreNutrients] = useState(false);

  const { isConnected } = useServerConnection();
  const { customNutrients: customNutrientDefs } = useCustomNutrients({
    enabled: isConnected,
  });

  const [customNutrientForm, setCustomNutrientForm] = useState<
    Record<string, string>
  >(() => {
    if (!customNutrientsProp) return {};
    const initial: Record<string, string> = {};
    for (const [name, value] of Object.entries(customNutrientsProp)) {
      const n = Number(value) || 0;
      initial[name] = formatFoodFormNumber(n, 'nutrient') || '';
    }
    return initial;
  });

  // Re-sync from the prop when its content changes (compared by content, as
  // the parent may hand over a fresh object each render).
  const customNutrientsPropKey = JSON.stringify(customNutrientsProp ?? null);
  const [syncedCustomNutrientsKey, setSyncedCustomNutrientsKey] = useState(
    customNutrientsPropKey
  );
  if (syncedCustomNutrientsKey !== customNutrientsPropKey) {
    setSyncedCustomNutrientsKey(customNutrientsPropKey);
    setCustomNutrientForm((prev) => {
      const next: Record<string, string> = {};
      if (customNutrientsProp) {
        for (const [name, value] of Object.entries(customNutrientsProp)) {
          const n = Number(value) || 0;
          next[name] = formatFoodFormNumber(n, 'nutrient') || '';
        }
      }
      const sameKeys =
        Object.keys(prev).length === Object.keys(next).length &&
        Object.entries(next).every(([k, v]) => prev[k] === v);
      return sameKeys ? prev : next;
    });
  }

  const updateCustomNutrient = (name: string, text: string) => {
    if (!DECIMAL_INPUT_REGEX.test(text)) return;
    // Build the next form from one consistent snapshot so the edited field and
    // every other field are read from the same object — no per-field stale reads.
    const nextForm = { ...customNutrientForm, [name]: text };
    setCustomNutrientForm(nextForm);
    if (!onCustomNutrientsChange) return;
    const numeric: Record<string, number> = {};
    for (const def of customNutrientDefs) {
      const parsed = parseDecimalInput(nextForm[def.name] ?? '');
      numeric[def.name] = Number.isFinite(parsed) ? parsed : 0;
    }
    // Preserve any stored custom-nutrient values that no longer have a matching
    // definition (e.g. the definition was deleted) so editing a food doesn't
    // silently drop them.
    for (const [key, raw] of Object.entries(nextForm)) {
      if (!(key in numeric)) {
        const parsed = parseDecimalInput(raw);
        numeric[key] = Number.isFinite(parsed) ? parsed : 0;
      }
    }
    onCustomNutrientsChange(numeric);
  };

  // AI gate for the inline AI estimate flow inside FoodUnitSelectorSheet.
  // Re-checked on every render so flipping the preference live takes effect.
  // The sheet itself further requires the swap to be incompatible
  // weight↔volume — compatible swaps stay on the math-only path.
  const { data: userAiConfigAllowed } = useUserAiConfigAllowed();
  const { data: activeAiServiceSetting } = useActiveAiServiceSetting({
    enabled: userAiConfigAllowed === true,
  });
  const { preferences: userPreferences } = usePreferences();
  const { carbDisplayBasis: preferredCarbDisplayBasis } =
    useFoodLoggingPreferences();
  const carbDisplayBasis = carbDisplayBasisProp ?? preferredCarbDisplayBasis;
  const useNetCarbs =
    carbDisplayBasisProp !== undefined
      ? carbDisplayBasis === 'excluding_fiber'
      : userPreferences?.show_net_carbs === true ||
        userPreferences?.carb_display_basis === 'excluding_fiber';
  const aiEstimatesAvailable =
    userAiConfigAllowed === true &&
    !!activeAiServiceSetting &&
    userPreferences?.ai_assisted_conversions !== false;
  const [autoScaleNutrition, setAutoScaleNutrition] = useState(
    initialAutoScaleNutritionEnabled
  );
  const [selectedUnitSelection, setSelectedUnitSelection] =
    useState<FoodUnitSelectionResult | null>(() =>
      normalizeSelectedUnitSelection(unitSelector?.selectedSelection)
    );
  const [showManualUpdateBanner, setShowManualUpdateBanner] = useState(() => {
    const initial = normalizeSelectedUnitSelection(
      unitSelector?.selectedSelection
    );
    return Boolean(
      initial?.kind === 'draft' && initial.requiresNutritionUpdate
    );
  });
  // A typed unit added with Skip starts with empty nutrients to type in, so
  // the "can't convert between units" warning does not apply to it.
  const [blankTypedUnit, setBlankTypedUnit] = useState<string | null>(null);
  const needsManualUpdate =
    showManualUpdateBanner &&
    !(
      blankTypedUnit !== null &&
      selectedUnitSelection?.variant.serving_unit === blankTypedUnit
    );
  const [selectedSavedVariantId, setSelectedSavedVariantId] = useState<
    string | undefined
  >(
    unitSelector?.selectedSelection?.kind === 'existing'
      ? unitSelector.selectedSelection.variant.id
      : unitSelector?.variants[0]?.id
  );
  const [textMuted, textPrimary, accentColor, infoBg, infoText] =
    useCSSVariable([
      '--color-text-muted',
      '--color-text-primary',
      '--color-accent-primary',
      '--color-bg-info',
      '--color-text-info',
    ]) as [string, string, string, string, string];
  const preciseNumericValuesRef = useRef<
    Partial<Record<NumericFoodFormField, number>>
  >(buildPreciseNumericValues(initialValues));
  const lastServingSizeRef = useRef(
    parseDecimalInput(initialValues?.servingSize ?? '')
  );
  // Remembers total carbs across a total -> net switch that clamps the shown
  // net carbs at zero (fiber > total), so switching back restores the total.
  const clampedNetCarbsTotalRef = useRef<number | null>(
    carbDisplayBasis === 'excluding_fiber' && initialRetainedTotalCarbs != null
      ? initialRetainedTotalCarbs
      : null
  );

  // A compatible-unit draft selection changes the form inside a state updater,
  // which runs during render. The refs that go with it (the precise numeric
  // mirror and the last serving size) are written here instead, after that
  // render has committed, from the committed form, so a discarded render never
  // leaves them ahead of what Save reads.
  const [pendingCompatibleDraft, setPendingCompatibleDraft] = useState<{
    variant: FoodUnitVariant;
    carbDisplayBasis: CarbDisplayBasis;
  } | null>(null);
  const latestFormRef = useRef(form);
  useLayoutEffect(() => {
    latestFormRef.current = form;
  });
  useLayoutEffect(() => {
    if (!pendingCompatibleDraft) return;
    const next = resolveCompatibleDraft(
      latestFormRef.current,
      pendingCompatibleDraft.variant,
      preciseNumericValuesRef.current,
      pendingCompatibleDraft.carbDisplayBasis
    );
    clampedNetCarbsTotalRef.current = next.clampedNetCarbsTotal;
    preciseNumericValuesRef.current = next.precise;
    if (isPositiveNumber(next.servingSize)) {
      lastServingSizeRef.current = next.servingSize;
    }
  }, [pendingCompatibleDraft]);
  // Provider refreshes update the live draft (fields the provider reported
  // only) without remounting, so unrelated edits such as notes and photos stay,
  // and the current unit selection is not re-applied over the new numbers.
  const [syncedRefreshRevision, setSyncedRefreshRevision] = useState<
    number | null
  >(null);
  if (refreshPatch && syncedRefreshRevision !== refreshPatch.revision) {
    setSyncedRefreshRevision(refreshPatch.revision);
    setForm((previous) => ({ ...previous, ...refreshPatch.values }));
  }
  const appliedRefreshRevisionRef = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (
      !refreshPatch ||
      appliedRefreshRevisionRef.current === refreshPatch.revision
    ) {
      return;
    }
    appliedRefreshRevisionRef.current = refreshPatch.revision;
    clampedNetCarbsTotalRef.current = null;
    preciseNumericValuesRef.current = {
      ...preciseNumericValuesRef.current,
      ...buildPreciseNumericValues(refreshPatch.values),
    };
  }, [refreshPatch]);
  const [hasTouchedAutoScale, setHasTouchedAutoScale] = useState(false);

  // Captured at the moment of an incompatible unit swap (the one that opens
  // the "manual update required" banner). Only used to know the post-swap
  // `fromUnit` for the AI request — the SCALING anchor is the food's trusted
  // default variant (see `trustedAnchor`), not the row's pre-swap state.
  const [swapContext, setSwapContext] = useState<{
    fromUnit: string;
  } | null>(null);
  // The food's trusted default variant — AI estimates ALWAYS scale from this.
  // Matches the web behavior of anchoring on the food's default so sequential
  // AI estimates don't compound off each other (`g default → cup AI → ml`
  // anchors on `g default`, not on the AI cup value). Re-derived from
  // `unitSelector.variants` whenever the variant list changes. Prefer a
  // non-AI default so AI estimates always scale from a manual ground
  // truth; if every variant is AI (unusual), the explicit default still
  // wins; final fallback is the first variant.
  const trustedAnchor = useMemo<FoodUnitVariant | null>(() => {
    const variants = unitSelector?.variants;
    if (!variants?.length) return null;
    return (
      variants.find(
        (v) => v.is_default === true && v.source !== 'ai_estimate'
      ) ??
      variants.find((v) => v.source !== 'ai_estimate') ??
      variants.find((v) => v.is_default === true) ??
      variants[0] ??
      null
    );
  }, [unitSelector?.variants]);
  const [isEstimatingAi, setIsEstimatingAi] = useState(false);
  // European labels print salt in grams where the food stores sodium in mg.
  // The unit only changes how the sodium field is typed; form.sodium stays
  // sodium (mg), so saving, auto-scaling and every consumer are unchanged.
  const [sodiumEntryUnit, setSodiumEntryUnit] =
    useState<SodiumEntryUnit>('sodium_mg');
  // The salt text as typed, kept with the sodium it produced so "0." or "0.50"
  // survive a keystroke. Once anything else rewrites sodium (auto-scale, a
  // unit swap, a label scan), the field shows that sodium as salt instead.
  const [saltDraft, setSaltDraft] = useState<{
    text: string;
    sodium: string;
  } | null>(null);
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const sodiumPickerInline =
    windowWidth >= SODIUM_PICKER_INLINE_MIN_WINDOW_WIDTH * fontScale;

  // Confidence-tone text colors for the AI badge that appears below the unit
  // row after AI auto-applies. Sparkle icon lives inside the picker dropdown
  // (FoodUnitSelectorSheet) — this badge is a tone-pill mirroring the style
  // used on FoodPhotoEstimateReviewScreen so AI surfaces feel consistent.
  const [aiSuccessText, aiWarningText, aiDangerText] = useCSSVariable([
    '--color-text-success',
    '--color-text-warning',
    '--color-text-danger-subtle',
  ]) as [string, string, string];
  const aiTextColorByTone: AiToneColors = {
    success: aiSuccessText,
    warning: aiWarningText,
    error: aiDangerText,
  };
  const aiBadgeBgClassByTone: Record<ConfidenceTone, string> = {
    success: 'bg-bg-success',
    warning: 'bg-bg-warning',
    error: 'bg-bg-danger-subtle',
  };

  const fieldRefs = useRef<
    Partial<Record<FieldRefName, TextInputInstance | null>>
  >({});

  const focusField = (field: FieldRefName) => {
    fieldRefs.current[field]?.focus();
  };

  const applyCompatibleDraftSelection = (variant: FoodUnitVariant) => {
    setForm(
      (previous) =>
        resolveCompatibleDraft(
          previous,
          variant,
          preciseNumericValuesRef.current,
          carbDisplayBasis
        ).form
    );
    // The refs that go with the new form are written after it commits.
    setPendingCompatibleDraft({ variant, carbDisplayBasis });
  };

  const update = (field: keyof FoodFormData, value: string) => {
    if (field === 'carbs' || field === 'fiber' || field === 'servingSize') {
      clampedNetCarbsTotalRef.current = null;
    }
    // Manual nutrition edits on an AI-tagged unit immediately take ownership
    // away from AI — the saved variant becomes 'manual' so it isn't mislabeled.
    // servingSize is intentionally excluded: that's a scale op, not a value
    // re-entry, and AI-then-auto-scale stays semantically "AI-sourced at the
    // original quantity". serving_unit changes route through the sheet, which
    // emits a fresh draft selection. Matches web's immediate-clear behavior.
    const isNutritionField =
      field !== 'nutriScoreCategory' && NUTRITION_FIELDS.includes(field);
    if (
      isNutritionField &&
      selectedUnitSelection &&
      selectedUnitSelection.variant.source === 'ai_estimate'
    ) {
      const clearedVariant: FoodUnitVariant = {
        ...selectedUnitSelection.variant,
        source: 'manual',
        ai_confidence: null,
      };
      const clearedSelection: FoodUnitSelectionResult = {
        kind: 'draft',
        variant: clearedVariant,
      };
      setSelectedUnitSelection(clearedSelection);
      setSelectedSavedVariantId(undefined);
      setShowManualUpdateBanner(false);
      void unitSelector?.onUnitSelectionChange?.(clearedSelection);
    }

    setForm((prev) => {
      if (
        NUMERIC_FOOD_FORM_FIELD_SET.has(field) &&
        (field !== 'servingSize' || !autoScaleNutrition)
      ) {
        const parsedValue = parseDecimalInput(value);
        if (Number.isFinite(parsedValue)) {
          preciseNumericValuesRef.current[field as NumericFoodFormField] =
            parsedValue;
        } else {
          delete preciseNumericValuesRef.current[field as NumericFoodFormField];
        }
      }

      if (
        field === 'servingUnit' &&
        convertServingSizeOnUnitChange &&
        value !== prev.servingUnit
      ) {
        const current = parseDecimalInput(prev.servingSize);
        // getConversionFactor returns null for incompatible units (e.g. g→cup),
        // in which case we leave the size value alone — the user is relabeling.
        const factor =
          Number.isFinite(current) && current > 0
            ? getConversionFactor(prev.servingUnit, value)
            : null;
        if (factor !== null && factor !== 0) {
          const converted = current / factor;
          const rounded = Math.round(converted * 10) / 10;
          preciseNumericValuesRef.current.servingSize = converted;
          return {
            ...prev,
            servingUnit: value,
            servingSize: String(rounded),
          };
        }
      }

      if (field !== 'servingSize' || !autoScaleNutrition) {
        return { ...prev, [field]: value };
      }

      const nextServingSize = parseDecimalInput(value);
      const currentServingSize =
        preciseNumericValuesRef.current.servingSize ??
        parseDecimalInput(prev.servingSize);
      const previousServingSize = isPositiveNumber(currentServingSize)
        ? currentServingSize
        : lastServingSizeRef.current;

      if (
        !isPositiveNumber(nextServingSize) ||
        !isPositiveNumber(previousServingSize)
      ) {
        return { ...prev, servingSize: value };
      }

      const ratio = nextServingSize / previousServingSize;
      const nutritionUpdates: Partial<FoodFormData> = {};
      NUTRITION_FIELDS.forEach((nutritionField) => {
        const preciseValue =
          preciseNumericValuesRef.current[
            nutritionField as NumericFoodFormField
          ] ?? parseDecimalInput(prev[nutritionField]);

        if (!Number.isFinite(preciseValue)) {
          nutritionUpdates[nutritionField] = prev[nutritionField];
          return;
        }

        const scaledValue = preciseValue * ratio;
        preciseNumericValuesRef.current[
          nutritionField as NumericFoodFormField
        ] = scaledValue;
        nutritionUpdates[nutritionField] = formatScaledInput(scaledValue);
      });
      preciseNumericValuesRef.current.servingSize = nextServingSize;

      return { ...prev, servingSize: value, ...nutritionUpdates };
    });
  };

  // The calories field shows and accepts the account's energy unit; the form
  // itself keeps kcal, like every variant and scan it is filled from.
  const caloriesInput = useEnergyInputText(form.calories, (value) =>
    update('calories', value)
  );
  // 4 kcal per gram of protein and carbs, 9 per gram of fat, 7 per gram of alcohol
  // (#2365). Offered once a macro has a value, and never changes anything unasked.
  const rawCarbsForKcal = macroGrams(form.carbs);
  const effectiveCarbsForKcal =
    useNetCarbs && rawCarbsForKcal != null
      ? toStoredTotalCarbs(
          rawCarbsForKcal,
          macroGrams(form.fiber) ?? 0,
          'excluding_fiber'
        )
      : rawCarbsForKcal;
  const macroKcal = caloriesFromMacros({
    protein: macroGrams(form.protein),
    carbs: effectiveCarbsForKcal,
    fat: macroGrams(form.fat),
    alcohol: macroGrams(form.alcoholG),
  });
  const handleCalculateFromMacros = () => {
    if (macroKcal === null) return;
    // Typed through the calories input, so the form keeps kcal whatever the account shows.
    caloriesInput.onChangeText(String(roundedEnergy(macroKcal, energyUnit)));
  };

  useEffect(() => {
    const servingSize = parseDecimalInput(form.servingSize);
    if (isPositiveNumber(servingSize)) {
      lastServingSizeRef.current = servingSize;
    }
  }, [form.servingSize]);

  const [syncedUnitSelector, setSyncedUnitSelector] = useState<{
    selectedSelection: FoodUnitSelectionResult | null | undefined;
    variants: FoodUnitVariant[] | undefined;
  } | null>(null);
  if (
    syncedUnitSelector === null ||
    syncedUnitSelector.selectedSelection !== unitSelector?.selectedSelection ||
    syncedUnitSelector.variants !== unitSelector?.variants
  ) {
    setSyncedUnitSelector({
      selectedSelection: unitSelector?.selectedSelection,
      variants: unitSelector?.variants,
    });
    const normalizedSelection = normalizeSelectedUnitSelection(
      unitSelector?.selectedSelection
    );
    setSelectedUnitSelection(normalizedSelection);
    setShowManualUpdateBanner(
      Boolean(
        normalizedSelection?.kind === 'draft' &&
        normalizedSelection.requiresNutritionUpdate
      )
    );
    setSelectedSavedVariantId(() => {
      if (normalizedSelection?.kind === 'existing') {
        return normalizedSelection.variant.id;
      }

      if (normalizedSelection?.kind === 'draft') {
        const backingSavedVariant = unitSelector?.variants.find(
          (variant) =>
            Boolean(variant.id) && variant.id === normalizedSelection.variant.id
        );
        return backingSavedVariant?.id;
      }

      return unitSelector?.variants[0]?.id;
    });
  }

  const selection = unitSelector?.selectedSelection;
  const selectionRequiresNutritionUpdate =
    selection?.kind === 'draft' ? selection.requiresNutritionUpdate : false;

  const selectionKey = selection
    ? `${selection.kind}|${selection.variant?.id}|${selection.variant?.serving_unit}|${selectionRequiresNutritionUpdate}`
    : null;
  const [syncedSelectionKey, setSyncedSelectionKey] = useState<string | null>(
    null
  );
  if (syncedSelectionKey !== selectionKey) {
    setSyncedSelectionKey(selectionKey);
    if (selection) {
      if (selection.kind === 'draft' && selection.requiresNutritionUpdate) {
        setForm((prev) =>
          prev.servingUnit === selection.variant.serving_unit
            ? prev
            : { ...prev, servingUnit: selection.variant.serving_unit }
        );
      } else if (selection.kind === 'draft') {
        setForm(
          (previous) =>
            resolveCompatibleDraft(
              previous,
              selection.variant,
              preciseNumericValuesRef.current,
              carbDisplayBasis
            ).form
        );
        setPendingCompatibleDraft({
          variant: selection.variant,
          carbDisplayBasis,
        });
      } else {
        setForm((prev) =>
          applyVariantToFormState(prev, selection.variant, carbDisplayBasis)
        );
      }
    }
  }

  // The precise values and last serving size that go with an existing-variant
  // selection are written after the render commits, not inside the state
  // updater above: an updater runs during render, and a discarded render must
  // not leave these refs ahead of the form that Save reads.
  const latestSelectionRef = useRef(selection);
  const appliedSelectionKeyRef = useRef<string | null | undefined>(undefined);
  const appliedCarbDisplayBasisRef = useRef(carbDisplayBasis);
  useLayoutEffect(() => {
    latestSelectionRef.current = selection;
  });
  useLayoutEffect(() => {
    const previousSelectionKey = appliedSelectionKeyRef.current;
    const selectionChanged = previousSelectionKey !== selectionKey;
    const basisChanged =
      appliedCarbDisplayBasisRef.current !== carbDisplayBasis;
    appliedSelectionKeyRef.current = selectionKey;
    appliedCarbDisplayBasisRef.current = carbDisplayBasis;

    if (selectionChanged) {
      const current = latestSelectionRef.current;
      if (!current) {
        // No selection on the first commit keeps a retained total seeded from
        // the opened form; clearing an existing selection drops it.
        if (previousSelectionKey != null) {
          clampedNetCarbsTotalRef.current = null;
        }
        return;
      }
      if (current.kind === 'draft') {
        // A compatible draft is resolved by the pending-draft effect, which
        // sets the retained total; an incompatible swap keeps the nutrition
        // (and any retained total) unchanged.
        return;
      }
      clampedNetCarbsTotalRef.current = clampedTotalCarbsForDisplay(
        current.variant.carbs,
        current.variant.dietary_fiber,
        carbDisplayBasis
      );
      const nextPrecise = {
        ...preciseNumericValuesRef.current,
        ...buildPreciseNumericValuesFromVariant(
          current.variant,
          carbDisplayBasis
        ),
      };
      // An unknown value on the new variant must not keep the previous one.
      if (
        current.variant.added_sugars === null ||
        current.variant.added_sugars === undefined
      ) {
        delete nextPrecise.addedSugars;
      }
      preciseNumericValuesRef.current = nextPrecise;
      lastServingSizeRef.current = current.variant.serving_size;
      return;
    }

    if (!basisChanged) return;
    // A live basis change keeps the user's draft edits: convert only the
    // displayed and precise carbohydrates to the new basis.
    const draft = latestFormRef.current;
    const carbs =
      preciseNumericValuesRef.current.carbs ?? parseDecimalInput(draft.carbs);
    if (!Number.isFinite(carbs)) return;
    const fiber =
      preciseNumericValuesRef.current.fiber ?? parseDecimalInput(draft.fiber);
    const fiberValue = Number.isFinite(fiber) ? fiber : 0;
    let nextCarbs: number;
    if (carbDisplayBasis === 'excluding_fiber') {
      const rawNetCarbs = carbs - fiberValue;
      clampedNetCarbsTotalRef.current = rawNetCarbs < 0 ? carbs : null;
      nextCarbs = Math.max(0, rawNetCarbs);
    } else {
      const clampedTotal = clampedNetCarbsTotalRef.current;
      nextCarbs =
        clampedTotal !== null && carbs === 0
          ? clampedTotal
          : carbs + fiberValue;
      clampedNetCarbsTotalRef.current = null;
    }
    preciseNumericValuesRef.current = {
      ...preciseNumericValuesRef.current,
      carbs: nextCarbs,
    };
    setForm((current) =>
      current.carbs === draft.carbs
        ? { ...current, carbs: formatFoodFormNumber(nextCarbs, 'nutrient') }
        : current
    );
  }, [selectionKey, carbDisplayBasis]);

  const [syncedVariants, setSyncedVariants] = useState<
    FoodUnitVariant[] | null | undefined
  >(null);
  if (syncedVariants === null || syncedVariants !== unitSelector?.variants) {
    setSyncedVariants(unitSelector?.variants);
    const variants = unitSelector?.variants;
    if (!variants?.length) {
      setSelectedSavedVariantId(undefined);
    } else {
      setSelectedSavedVariantId((previous) =>
        previous && variants.some((variant) => variant.id === previous)
          ? previous
          : variants[0]?.id
      );
    }
  }

  const [syncedAutoScale, setSyncedAutoScale] = useState<{
    show: boolean;
    initial: boolean;
  } | null>(null);
  if (
    syncedAutoScale === null ||
    syncedAutoScale.show !== showAutoScaleNutrition ||
    syncedAutoScale.initial !== initialAutoScaleNutritionEnabled
  ) {
    setSyncedAutoScale({
      show: showAutoScaleNutrition,
      initial: initialAutoScaleNutritionEnabled,
    });
    if (!showAutoScaleNutrition) {
      setHasTouchedAutoScale(false);
      setAutoScaleNutrition(false);
    } else if (!hasTouchedAutoScale) {
      setAutoScaleNutrition(initialAutoScaleNutritionEnabled);
    }
  }

  const handleUnitSelectorSelection = async (
    selection: FoodUnitSelectionResult
  ) => {
    // For incompatible swaps that surface the manual-update banner, capture
    // the unit so the inline AI button knows what it's converting FROM. The
    // scaling anchor itself is always the food's trusted default variant (see
    // `trustedAnchor`) — not the pre-swap form state — so sequential AI
    // estimates don't compound off each other.
    if (
      selection.kind === 'draft' &&
      selection.requiresNutritionUpdate === true
    ) {
      const prevUnit = form.servingUnit;
      if (prevUnit && prevUnit !== selection.variant.serving_unit) {
        setSwapContext({ fromUnit: selection.variant.serving_unit });
      } else {
        setSwapContext(null);
      }
    } else {
      // Any non-swap path invalidates the AI anchor.
      setSwapContext(null);
    }

    const nextSelection = normalizeSelectedUnitSelection(
      (await unitSelector?.onUnitSelectionChange?.(selection)) ?? selection
    );

    if (!nextSelection) return;

    setSelectedUnitSelection(nextSelection);
    setShowManualUpdateBanner(
      Boolean(
        nextSelection.kind === 'draft' && nextSelection.requiresNutritionUpdate
      )
    );
    if (nextSelection.kind === 'existing') {
      setSelectedSavedVariantId(nextSelection.variant.id);
    }
    if (nextSelection.kind === 'existing') {
      preciseNumericValuesRef.current = buildPreciseNumericValuesFromVariant(
        nextSelection.variant,
        carbDisplayBasis
      );
      clampedNetCarbsTotalRef.current = clampedTotalCarbsForDisplay(
        nextSelection.variant.carbs,
        nextSelection.variant.dietary_fiber,
        carbDisplayBasis
      );
      lastServingSizeRef.current = nextSelection.variant.serving_size;
    }
    if (nextSelection.kind === 'draft') {
      if (nextSelection.requiresNutritionUpdate) {
        // AI eligibility for this swap is gauged against the food's trusted
        // anchor unit (what AI would actually convert to), not the pre-swap
        // form state. Keeps auto-scale ON only when AI has a real path forward.
        const canAiConvert = shouldOfferAiConversion(
          trustedAnchor?.serving_unit ?? '',
          nextSelection.variant.serving_unit
        );

        if (!canAiConvert) {
          setAutoScaleNutrition(false);
          setHasTouchedAutoScale(true);
        }

        setForm((previous) =>
          applyVariantUnitToFormState(previous, nextSelection.variant)
        );
        return;
      }

      applyCompatibleDraftSelection(nextSelection.variant);
      return;
    }

    setForm((previous) =>
      applyVariantToFormState(previous, nextSelection.variant, carbDisplayBasis)
    );
  };

  // "Pick or type" (#4161, #1940): a typed name is a new unit of this food.
  const [newUnitName, setNewUnitName] = useState<string | null>(null);
  const existingUnits = [
    form.servingUnit,
    ...(unitSelector?.variants.map((variant) => variant.serving_unit) ?? []),
    ...(portions?.items.map((portion) => portion.name) ?? []),
    ...(equivalents?.items.map((equivalent) => equivalent.serving_unit) ?? []),
  ];
  const createUnitOption = (query: string) => {
    const check = checkFoodUnitName(query, existingUnits);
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

  const aiEstimateRequestIdRef = useRef(0);

  /** Skip: the serving becomes one of the typed unit, its nutrients typed here. */
  const applyBlankTypedUnit = (name: string) => {
    aiEstimateRequestIdRef.current += 1;
    setNewUnitName(null);
    setBlankTypedUnit(name);
    setSwapContext(null);
    setAutoScaleNutrition(false);
    setHasTouchedAutoScale(true);
    clampedNetCarbsTotalRef.current = null;
    preciseNumericValuesRef.current = { servingSize: 1 };
    lastServingSizeRef.current = 1;
    setForm((previous) => {
      const next = { ...previous, servingSize: '1', servingUnit: name };
      for (const field of NUTRITION_FIELDS) next[field] = '';
      return next;
    });
    setCustomNutrientForm({});
    onCustomNutrientsChange?.({});
    if (!unitSelector) return;
    const built = buildFoodUnitVariant({ name });
    if (!built) return;
    const draft: FoodUnitSelectionResult = {
      kind: 'draft',
      variant: { ...typedUnitDraft(built), custom_nutrients: {} },
      requiresNutritionUpdate: true,
    };
    setSelectedUnitSelection(draft);
    setSelectedSavedVariantId(undefined);
    void unitSelector.onUnitSelectionChange?.(draft);
  };

  const createUnit = (name: string) => {
    // Without a gram or milliliter serving there is nothing to measure against.
    if (
      getFoodPortionUnit(form.servingUnit) &&
      isPositiveNumber(parseDecimalInput(form.servingSize))
    ) {
      setNewUnitName(name);
    } else {
      applyBlankTypedUnit(name);
    }
  };

  const formWithPreciseValues = (): FoodFormData => ({
    ...form,
    ...Object.fromEntries(
      NUMERIC_FOOD_FORM_FIELDS.map((field) => [
        field,
        preciseNumericValuesRef.current[field] != null
          ? toPreciseFormString(preciseNumericValuesRef.current[field])
          : form[field],
      ])
    ),
  });

  const saveTypedUnit = (amount: number) => {
    const unit = getFoodPortionUnit(form.servingUnit);
    if (newUnitName === null || !unit) return;
    aiEstimateRequestIdRef.current += 1;
    // With a Named portions list it is one more row there.
    if (portions) {
      portions.onChange([
        ...portions.items,
        { name: newUnitName, amount, unit },
      ]);
      setNewUnitName(null);
      return;
    }
    const referenceValues = formWithPreciseValues();
    const referenceCarbs =
      clampedNetCarbsTotalRef.current ??
      totalCarbsForDisplayBasis(
        parseDecimalInput(referenceValues.carbs) || 0,
        parseDecimalInput(referenceValues.fiber ?? '') || 0,
        carbDisplayBasis
      );
    const built = buildFoodUnitVariant({
      name: newUnitName,
      amount,
      reference: buildVariantFromFormData(
        { ...referenceValues, carbs: String(referenceCarbs) },
        selectedUnitSelection,
        onCustomNutrientsChange
          ? Object.fromEntries(
              Object.entries(customNutrientForm).map(([key, value]) => [
                key,
                parseDecimalInput(value) || 0,
              ])
            )
          : undefined
      ),
    });
    if (!built) throw new Error('No serving to measure the unit against');
    const variant = typedUnitDraft(built);
    const draft: FoodUnitSelectionResult = { kind: 'draft', variant };
    clampedNetCarbsTotalRef.current = clampedTotalCarbsForDisplay(
      variant.carbs,
      variant.dietary_fiber,
      carbDisplayBasis
    );
    preciseNumericValuesRef.current = buildPreciseNumericValuesFromVariant(
      variant,
      carbDisplayBasis
    );
    lastServingSizeRef.current = 1;
    setForm((previous) => ({
      ...applyCompatibleDraftToFormState(
        previous,
        variant,
        variant,
        carbDisplayBasis
      ),
      servingSize: '1',
    }));
    if (variant.custom_nutrients) {
      const numericCustom = Object.fromEntries(
        Object.entries(variant.custom_nutrients).flatMap(([key, value]) => {
          const parsed = typeof value === 'number' ? value : Number(value);
          return Number.isFinite(parsed) ? [[key, parsed]] : [];
        })
      );
      setCustomNutrientForm(
        Object.fromEntries(
          Object.entries(numericCustom).map(([key, value]) => [
            key,
            formatScaledInput(value),
          ])
        )
      );
      onCustomNutrientsChange?.(numericCustom);
    }
    setSelectedUnitSelection(draft);
    setShowManualUpdateBanner(false);
    setNewUnitName(null);
    void unitSelector?.onUnitSelectionChange?.(draft);
  };

  const selectServingUnit = (value: string) => {
    if (value.startsWith(NEW_UNIT_PREFIX)) {
      createUnit(value.slice(NEW_UNIT_PREFIX.length));
    } else {
      update('servingUnit', value);
    }
  };

  /**
   * Inline AI estimate: invoked from the button next to the manual-update
   * banner. Uses the captured pre-swap context as the AI anchor — sends
   * `fromAmount {fromUnit}` and asks for the equivalent in `{prevUnit}`,
   * then scales the trusted default variant's nutrition by `estimatedAmount /
   * anchor.serving_size`.
   *
   * On success: auto-fills the row's nutrition, stamps AI provenance on the
   * pending draft variant, restores Auto-Scale to the user's intent, and
   * dismisses the banner. No "Use this" confirmation step — this surface is
   * a single-tap commitment. Manual edits to nutrition fields afterward keep
   * the AI tag visible until save-time (see `update()` + `handleSubmitPress`)
   * which prompts the user to keep or remove the badge.
   */
  const handleAiEstimate = async () => {
    const context = swapContext;
    const anchor = trustedAnchor;
    if (!context || !anchor) return;
    if (!(Number.isFinite(anchor.serving_size) && anchor.serving_size > 0)) {
      Toast.show({
        type: 'error',
        text1: t('foodForm.ai.couldNotEstimate', {
          defaultValue: "Couldn't estimate",
        }),
        text2: t('foodForm.ai.noTrustedDefault', {
          defaultValue: 'The food has no trusted default to scale from.',
        }),
      });
      return;
    }
    const fromAmount =
      preciseNumericValuesRef.current.servingSize ??
      parseDecimalInput(form.servingSize);
    if (!Number.isFinite(fromAmount) || fromAmount <= 0) {
      Toast.show({
        type: 'error',
        text1: t('foodForm.ai.servingSizeRequired', {
          defaultValue: 'Set a serving size first',
        }),
      });
      return;
    }

    const requestId = ++aiEstimateRequestIdRef.current;
    setIsEstimatingAi(true);
    try {
      const result = await requestAiUnitConversion({
        foodId: unitSelector?.foodId ?? 'pending-new-food',
        foodName: form.name.trim() || 'Untitled food',
        brand: form.brand.trim() || undefined,
        fromUnit: context.fromUnit,
        fromAmount,
        toUnit: anchor.serving_unit,
        knownVariants: (unitSelector?.variants ?? []).map((v) => ({
          amount: v.serving_size,
          unit: v.serving_unit,
        })),
      });
      if (aiEstimateRequestIdRef.current !== requestId) return;

      // AI tells us: `fromAmount {fromUnit}` ≡ `estimatedAmount {anchor.unit}`.
      // The trusted anchor defines nutrition for `anchor.serving_size
      // {anchor.unit}`. So the new nutrition for `fromAmount {fromUnit}` is
      //   anchor.nutrition × (estimatedAmount / anchor.serving_size).
      // Anchoring on the food's default (not on the pre-swap form state)
      // matches web behavior and prevents AI estimates from compounding off
      // earlier AI values.
      const ratio = result.estimatedAmount / anchor.serving_size;
      const scaledNutrition: Partial<FoodFormData> = {};
      const scaledPreciseUpdates: Partial<
        Record<NumericFoodFormField, number>
      > = {};
      const anchorNutritionByField: Partial<
        Record<NumericFoodFormField, number>
      > = {
        calories: anchor.calories,
        protein: anchor.protein,
        carbs: anchor.carbs,
        fat: anchor.fat,
        fiber: anchor.dietary_fiber,
        saturatedFat: anchor.saturated_fat,
        transFat: anchor.trans_fat,
        sodium: anchor.sodium,
        sugars: anchor.sugars,
        potassium: anchor.potassium,
        cholesterol: anchor.cholesterol,
        calcium: anchor.calcium,
        iron: anchor.iron,
        vitaminA: anchor.vitamin_a,
        vitaminC: anchor.vitamin_c,
        caffeineMg: anchor.caffeine_mg,
        waterMl: anchor.water_ml,
        alcoholG: anchor.alcohol_g,
        addedSugars: anchor.added_sugars ?? undefined,
      };
      const scaledAnchorFiber = Number.isFinite(anchor.dietary_fiber)
        ? (anchor.dietary_fiber as number) * ratio
        : 0;
      const hasAnchorCarbs = Number.isFinite(anchorNutritionByField.carbs);
      const scaledAnchorCarbs = hasAnchorCarbs
        ? (anchorNutritionByField.carbs as number) * ratio
        : 0;
      NUTRITION_FIELDS.forEach((field) => {
        const anchorValue =
          anchorNutritionByField[field as NumericFoodFormField];
        if (!Number.isFinite(anchorValue)) return;
        const scaled = (anchorValue as number) * ratio;
        const next =
          field === 'carbs'
            ? carbsForDisplayBasis(scaled, scaledAnchorFiber, carbDisplayBasis)
            : scaled;
        scaledNutrition[field] = formatScaledInput(next);
        scaledPreciseUpdates[field as NumericFoodFormField] = next;
      });

      // Unknown added sugars on the anchor means unknown here too, not the
      // value typed for the previous unit.
      const nextPreciseValues = {
        ...preciseNumericValuesRef.current,
        ...scaledPreciseUpdates,
      };
      if (!Number.isFinite(anchor.added_sugars)) {
        scaledNutrition.addedSugars = '';
        delete nextPreciseValues.addedSugars;
      }

      // Apply scaled nutrition + clear banner. We don't change servingSize or
      // servingUnit — the row already has the user's chosen new unit.
      clampedNetCarbsTotalRef.current = hasAnchorCarbs
        ? clampedTotalCarbsForDisplay(
            scaledAnchorCarbs,
            scaledAnchorFiber,
            carbDisplayBasis
          )
        : null;
      preciseNumericValuesRef.current = nextPreciseValues;
      setForm((prev) => ({ ...prev, ...scaledNutrition }));
      setShowManualUpdateBanner(false);

      // Build an AI-tagged draft variant so the parent screen's deferred-POST
      // pattern (FoodFormScreen.handleSubmit → buildVariantFromFormData) picks
      // up source/ai_confidence. Variants carry total carbs while the form's
      // displayed and precise values stay in the active display basis; on
      // submit, buildVariantFromFormData spreads this variant first, then
      // overwrites with the form's current numbers — so later manual edits
      // override the AI nutrition while the provenance tag still survives
      // unless update() explicitly clears it.
      const aiVariant: FoodUnitVariant = {
        id: FORM_DRAFT_UNIT_ID,
        serving_size: fromAmount,
        serving_unit: context.fromUnit,
        calories: scaledPreciseUpdates.calories ?? 0,
        protein: scaledPreciseUpdates.protein ?? 0,
        carbs: scaledAnchorCarbs,
        fat: scaledPreciseUpdates.fat ?? 0,
        dietary_fiber: scaledPreciseUpdates.fiber,
        saturated_fat: scaledPreciseUpdates.saturatedFat,
        trans_fat: scaledPreciseUpdates.transFat,
        sodium: scaledPreciseUpdates.sodium,
        sugars: scaledPreciseUpdates.sugars,
        potassium: scaledPreciseUpdates.potassium,
        cholesterol: scaledPreciseUpdates.cholesterol,
        calcium: scaledPreciseUpdates.calcium,
        iron: scaledPreciseUpdates.iron,
        vitamin_a: scaledPreciseUpdates.vitaminA,
        vitamin_c: scaledPreciseUpdates.vitaminC,
        caffeine_mg: scaledPreciseUpdates.caffeineMg,
        water_ml: scaledPreciseUpdates.waterMl,
        alcohol_g: scaledPreciseUpdates.alcoholG,
        added_sugars: scaledPreciseUpdates.addedSugars ?? null,
        // Same anchor and ratio as above, so the screen keeps the food's
        // custom nutrients instead of clearing them for this draft.
        custom_nutrients: scaleCompatibleDraftVariant(
          anchor,
          result.estimatedAmount
        ).custom_nutrients,
        source: 'ai_estimate',
        ai_confidence: result.confidence,
      };
      const aiSelection: FoodUnitSelectionResult = {
        kind: 'draft',
        variant: aiVariant,
      };
      setSelectedUnitSelection(aiSelection);
      // Propagate to the screen so its pendingUnitSelection picks up the AI
      // tags — buildVariantFromFormData spreads this variant on submit.
      void unitSelector?.onUnitSelectionChange?.(aiSelection);

      setSwapContext(null);
    } catch {
      const message = t('foodForm.ai.estimateFailed', {
        defaultValue: 'AI estimate failed.',
      });
      Toast.show({
        type: 'error',
        text1: t('foodForm.ai.couldNotEstimate', {
          defaultValue: "Couldn't estimate",
        }),
        text2: message,
      });
    } finally {
      setIsEstimatingAi(false);
    }
  };

  const renderTextField = (
    label: string,
    field: keyof FoodFormData,
    placeholder: string,
    required?: boolean,
    nextField?: FieldRefName
  ) => (
    <View className="gap-1.5">
      <Text className="text-text-secondary text-sm font-medium">
        {label}
        {required ? ' *' : ''}
      </Text>
      <FormInput
        ref={(node) => {
          fieldRefs.current[field as FieldRefName] = node;
        }}
        placeholder={placeholder}
        value={form[field]}
        onChangeText={(v) => update(field, v)}
        autoCapitalize="words"
        autoCorrect={false}
        returnKeyType={nextField ? 'next' : 'done'}
        onSubmitEditing={nextField ? () => focusField(nextField) : undefined}
      />
    </View>
  );

  const renderNumericField = (
    label: string,
    field: keyof FoodFormData,
    unit?: string,
    required?: boolean,
    nextField?: FieldRefName
  ) => (
    <View className="gap-1.5 flex-1">
      <Text className="text-text-secondary text-sm font-medium">
        {label}
        {unit ? ` (${unit})` : ''}
        {required ? ' *' : ''}
      </Text>
      <FormInput
        ref={(node) => {
          fieldRefs.current[field as FieldRefName] = node;
        }}
        placeholder="0"
        value={form[field]}
        onChangeText={(v) => {
          if (DECIMAL_INPUT_REGEX.test(v)) update(field, v);
        }}
        keyboardType="decimal-pad"
      />
    </View>
  );

  const renderSodiumField = () => {
    const asSalt = sodiumEntryUnit === 'salt_g';
    const label = asSalt
      ? t('foodForm.saltG', { defaultValue: 'Salt (g)' })
      : `${t('nutrients.sodium', { defaultValue: 'Sodium' })} (mg)`;
    let value = form.sodium;
    if (asSalt) {
      if (saltDraft && saltDraft.sodium === form.sodium) {
        value = saltDraft.text;
      } else {
        const sodiumMg = parseDecimalInput(form.sodium);
        value = Number.isFinite(sodiumMg)
          ? String(sodiumMgToSaltGrams(sodiumMg))
          : '';
      }
    }
    return (
      <View className="gap-1.5 flex-1">
        <Text className="text-text-secondary text-sm font-medium">{label}</Text>
        <View
          testID="sodium-field-controls"
          className={sodiumPickerInline ? 'flex-row gap-1.5' : 'gap-1.5'}
        >
          <FormInput
            ref={(node) => {
              fieldRefs.current.sodium = node;
            }}
            className={sodiumPickerInline ? 'flex-1' : ''}
            style={{ minWidth: 0 }}
            accessibilityLabel={label}
            placeholder="0"
            value={value}
            onChangeText={(v) => {
              if (!DECIMAL_INPUT_REGEX.test(v)) return;
              if (!asSalt) {
                update('sodium', v);
                return;
              }
              const saltGrams = parseDecimalInput(v);
              // Refuse a keystroke that leaves the salt unreadable ("1..5"),
              // so the field never shows text that would save no sodium. A
              // lone separator is let through: it is how ".5" starts.
              const trimmed = v.trim();
              if (
                !Number.isFinite(saltGrams) &&
                trimmed !== '' &&
                trimmed !== '.' &&
                trimmed !== ','
              ) {
                return;
              }
              const sodium = Number.isFinite(saltGrams)
                ? String(saltGramsToSodiumMg(saltGrams))
                : '';
              setSaltDraft({ text: v, sodium });
              update('sodium', sodium);
            }}
            keyboardType="decimal-pad"
          />
          <BottomSheetPicker
            value={sodiumEntryUnit}
            options={[
              {
                value: 'sodium_mg',
                label: t('foodForm.sodiumOption', {
                  defaultValue: 'Sodium (mg)',
                }),
              },
              {
                value: 'salt_g',
                label: t('foodForm.saltOption', { defaultValue: 'Salt (g)' }),
              },
            ]}
            onSelect={(unit) => {
              setSodiumEntryUnit(unit);
              setSaltDraft(null);
            }}
            title={t('foodForm.sodiumEntryUnit', {
              defaultValue: 'Enter sodium as',
            })}
            renderTrigger={({ onPress }) => (
              <TouchableOpacity
                onPress={onPress}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel={t('foodForm.sodiumEntryUnit', {
                  defaultValue: 'Enter sodium as',
                })}
                className={`bg-raised rounded-lg border border-border-subtle px-2.5 flex-row items-center gap-1${sodiumPickerInline ? '' : ' justify-between'}`}
                style={{ height: 44 }}
              >
                {/* Short word on the trigger; the field label above carries the unit. */}
                <Text className="text-text-primary" style={{ fontSize: 16 }}>
                  {asSalt
                    ? t('foodForm.saltShort', { defaultValue: 'salt' })
                    : t('foodForm.sodiumShort', { defaultValue: 'sodium' })}
                </Text>
                <Icon
                  name="chevron-down"
                  size={12}
                  color={textMuted}
                  weight="medium"
                />
              </TouchableOpacity>
            )}
          />
        </View>
      </View>
    );
  };

  const submitForm = () => {
    const retainedTotalCarbs =
      carbDisplayBasis === 'excluding_fiber'
        ? clampedNetCarbsTotalRef.current
        : null;
    const data = formWithPreciseValues();
    if (retainedTotalCarbs !== null) {
      onSubmit(data, { retainedTotalCarbs });
      return;
    }
    onSubmit(data);
  };

  const [appliedLabelScan, setAppliedLabelScan] = useState<{
    scan: typeof nutritionLabelScan;
    patch: Partial<FoodFormData> | null;
    retainedTotalCarbs: number | null;
  } | null>(null);
  if (appliedLabelScan?.scan !== nutritionLabelScan) {
    let patch: Partial<FoodFormData> | null = null;
    let retainedTotalCarbs: number | null = null;
    if (nutritionLabelScan) {
      const fiberFallback = parseDecimalInput(form.fiber) || 0;
      patch = labelScanToNutritionPatch(nutritionLabelScan.result, {
        carbDisplayBasis,
        fallbackFiber: fiberFallback,
      });
      const scannedCarbs = nutritionLabelScan.result.carbs;
      const scannedFiber =
        typeof nutritionLabelScan.result.fiber === 'number' &&
        Number.isFinite(nutritionLabelScan.result.fiber)
          ? nutritionLabelScan.result.fiber
          : fiberFallback;
      retainedTotalCarbs =
        typeof scannedCarbs === 'number' && Number.isFinite(scannedCarbs)
          ? clampedTotalCarbsForDisplay(
              scannedCarbs,
              scannedFiber,
              carbDisplayBasis
            )
          : null;
      const displayValues = buildDisplayFormState(patch);
      const displayPatch: Partial<FoodFormData> = {};
      for (const field of Object.keys(patch) as Exclude<
        keyof FoodFormData,
        'nutriScoreCategory'
      >[]) {
        displayPatch[field] = displayValues[field];
      }
      // Update both representations without triggering serving-size auto-scaling
      // or replacing the selected variant and the rest of the live draft.
      setForm((previous) => ({ ...previous, ...displayPatch }));
    }
    setAppliedLabelScan({
      scan: nutritionLabelScan,
      patch,
      retainedTotalCarbs,
    });
  }

  // Same rule as the selection refs above: the precise values for a scan are
  // written after the render that shows it has committed. Use the live precise
  // fiber when the scan omits fiber, since the displayed fiber may be rounded.
  const appliedLabelScanEffectRef = useRef<typeof appliedLabelScan>(null);
  useLayoutEffect(() => {
    if (appliedLabelScanEffectRef.current === appliedLabelScan) return;
    appliedLabelScanEffectRef.current = appliedLabelScan;
    const scan = appliedLabelScan?.scan;
    if (!scan) return;
    const fiberFallback =
      preciseNumericValuesRef.current.fiber ?? parseDecimalInput(form.fiber);
    const patch = labelScanToNutritionPatch(scan.result, {
      carbDisplayBasis,
      fallbackFiber: fiberFallback,
    });
    const scannedCarbs = scan.result.carbs;
    const scannedFiber =
      typeof scan.result.fiber === 'number' &&
      Number.isFinite(scan.result.fiber)
        ? scan.result.fiber
        : fiberFallback;
    clampedNetCarbsTotalRef.current =
      typeof scannedCarbs === 'number' && Number.isFinite(scannedCarbs)
        ? clampedTotalCarbsForDisplay(
            scannedCarbs,
            scannedFiber,
            carbDisplayBasis
          )
        : null;
    preciseNumericValuesRef.current = {
      ...preciseNumericValuesRef.current,
      ...buildPreciseNumericValues(patch),
    };
  }, [appliedLabelScan, carbDisplayBasis, form.fiber]);

  // Report the serving pair after every commit, below every layout effect that
  // can write precise values (selection, refresh patch, compatible draft and
  // label scan), so a caller refreshing from source scales to the serving Save
  // will submit rather than the rounded display text.
  const reportedServingRef = useRef<{
    precise: number | null;
    unit: string;
  }>({
    precise: (() => {
      const initialPrecise =
        buildPreciseNumericValues(initialValues).servingSize;
      return initialPrecise !== undefined && Number.isFinite(initialPrecise)
        ? initialPrecise
        : null;
    })(),
    unit: initialValues?.servingUnit ?? '',
  });
  const lastReportedServingRef = useRef<{
    servingSize: string;
    servingUnit: string;
    preciseServingSize: number | null;
  } | null>(null);
  useLayoutEffect(() => {
    if (!(form.servingSize || form.servingUnit)) return;
    const precise = preciseNumericValuesRef.current.servingSize;
    const preciseServingSize =
      precise !== undefined && Number.isFinite(precise) ? precise : null;
    const previous = reportedServingRef.current;
    const previousPrecisePositive =
      previous.precise !== null && isPositiveNumber(previous.precise)
        ? previous.precise
        : null;
    const nextPrecisePositive =
      preciseServingSize !== null && isPositiveNumber(preciseServingSize)
        ? preciseServingSize
        : null;
    // Only an auto-scaled serving-size edit rescales the nutrition values;
    // unit relabels and serving switches report null.
    const ratio =
      autoScaleNutrition &&
      previous.unit === form.servingUnit &&
      previousPrecisePositive !== null &&
      nextPrecisePositive !== null &&
      previousPrecisePositive !== nextPrecisePositive
        ? nextPrecisePositive / previousPrecisePositive
        : null;
    reportedServingRef.current = {
      precise: nextPrecisePositive ?? previous.precise,
      unit: form.servingUnit,
    };
    const last = lastReportedServingRef.current;
    if (
      last &&
      last.servingSize === form.servingSize &&
      last.servingUnit === form.servingUnit &&
      last.preciseServingSize === preciseServingSize &&
      ratio === null
    ) {
      return;
    }
    lastReportedServingRef.current = {
      servingSize: form.servingSize,
      servingUnit: form.servingUnit,
      preciseServingSize,
    };
    onServingChange?.(
      form.servingSize,
      form.servingUnit,
      ratio,
      preciseServingSize
    );
  });

  // Precise fiber can change without changing its displayed text (for example
  // 5.14 vs 5.11 both show 5.1 after a serving switch or auto-scale), so report
  // the submission-precision pair after any commit that changed it. Keep this
  // below every layout effect that can write precise values (selection, refresh
  // patch, compatible draft and label scan) so it reports the final pair.
  const lastReportedFiberRef = useRef<{
    fiber: string;
    precise: number | null;
  } | null>(null);
  useLayoutEffect(() => {
    const fiber = form.fiber ?? '';
    const preciseFiber = preciseNumericValuesRef.current.fiber ?? null;
    const last = lastReportedFiberRef.current;
    if (last && last.fiber === fiber && last.precise === preciseFiber) return;
    lastReportedFiberRef.current = { fiber, precise: preciseFiber };
    onFiberChange?.(fiber, preciseFiber);
  });

  const handleSubmitPress = () => {
    if (isSubmitting || submitDisabled) return;
    if (!needsManualUpdate) {
      submitForm();
      return;
    }

    Alert.alert(
      t('foodForm.manualUpdate.title', {
        defaultValue: 'Manual Nutrition Update',
      }),
      t('foodForm.manualUpdate.message', {
        defaultValue:
          "Can't convert between units. Update nutrition values manually before saving.",
      }),
      [
        {
          text: t('common.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
        {
          text: t('foodForm.manualUpdate.saveAnyway', {
            defaultValue: 'Save Anyway',
          }),
          onPress: submitForm,
        },
      ]
    );
  };

  useEffect(() => {
    if (!submitRequestRef) return;
    submitRequestRef.current = handleSubmitPress;
    return () => {
      submitRequestRef.current = null;
    };
  });

  return (
    <KeyboardAvoidingView
      className="flex-1"
      behavior={Platform.OS === 'ios' ? 'padding' : 'padding'}
    >
      <ScrollView
        className="flex-1"
        contentContainerClassName="px-4 pt-4 pb-20 gap-4"
        keyboardShouldPersistTaps="handled"
      >
        {headerChildren}
        <View className="bg-surface rounded-xl p-4 gap-4 shadow-sm">
          {/* Food info */}
          {renderTextField(
            t('foodForm.foodName', { defaultValue: 'Food Name' }),
            'name',
            t('foodForm.foodNamePlaceholder', {
              defaultValue: 'e.g. Chicken Breast',
            }),
            true,
            'brand'
          )}
          {renderTextField(
            t('foodForm.brand', { defaultValue: 'Brand' }),
            'brand',
            t('foodForm.optional', { defaultValue: 'Optional' }),
            false,
            'servingSize'
          )}
          {/* Serving */}
          <View className="flex-row gap-3">
            {renderNumericField(
              t('foodForm.servingSize', { defaultValue: 'Serving Size' }),
              'servingSize',
              undefined,
              false,
              'calories'
            )}
            <View className="gap-1.5 flex-1">
              <Text className="text-text-secondary text-sm font-medium">
                {t('foodForm.servingUnit', { defaultValue: 'Serving Unit' })}
              </Text>
              {unitSelector ? (
                <FoodUnitSelectorSheet
                  variants={unitSelector.variants}
                  selectedVariantId={selectedSavedVariantId}
                  selectedSelection={selectedUnitSelection}
                  title={t('foodForm.selectUnit', {
                    defaultValue: 'Select Unit',
                  })}
                  onSelect={handleUnitSelectorSelection}
                  onCreateUnit={createUnit}
                  existingUnits={existingUnits}
                  renderTrigger={({ onPress }) => (
                    <TouchableOpacity
                      onPress={onPress}
                      activeOpacity={0.7}
                      className="bg-raised rounded-lg border border-border-subtle px-3 py-2.5 flex-row items-center justify-between"
                      style={{ height: 44 }}
                    >
                      <Text
                        className="text-text-primary flex-1 pr-2"
                        style={{ fontSize: 16 }}
                        numberOfLines={1}
                      >
                        {form.servingUnit
                          ? localizeFoodUnit(form.servingUnit, t)
                          : t('foodForm.unit', { defaultValue: 'unit' })}
                      </Text>
                      <Icon
                        name="chevron-down"
                        size={12}
                        color={textMuted}
                        weight="medium"
                      />
                    </TouchableOpacity>
                  )}
                />
              ) : (
                <BottomSheetPicker
                  value={form.servingUnit}
                  sections={makeServingUnitSections(t)}
                  onSelect={selectServingUnit}
                  createOption={createUnitOption}
                  searchPlaceholder={t('foodUnit.pickOrType', {
                    defaultValue: 'Pick or type a unit',
                  })}
                  title={t('foodForm.selectUnit', {
                    defaultValue: 'Select Unit',
                  })}
                  placeholder={t('foodForm.unit', { defaultValue: 'unit' })}
                  renderTrigger={({ onPress, selectedOption }) => (
                    <TouchableOpacity
                      onPress={onPress}
                      activeOpacity={0.7}
                      className="bg-raised rounded-lg border border-border-subtle px-3 py-2.5 flex-row items-center justify-between"
                      style={{ height: 44 }}
                    >
                      <Text
                        className={
                          form.servingUnit
                            ? 'text-text-primary'
                            : 'text-text-muted'
                        }
                        style={{ fontSize: 16 }}
                        numberOfLines={1}
                      >
                        {selectedOption?.label ??
                          (form.servingUnit ||
                            t('foodForm.unit', { defaultValue: 'unit' }))}
                      </Text>
                      <Icon
                        name="chevron-down"
                        size={12}
                        color={textMuted}
                        weight="medium"
                      />
                    </TouchableOpacity>
                  )}
                />
              )}
            </View>
          </View>

          {portions ? (
            <NamedFoodPortionsSection
              items={portions.items}
              onChange={portions.onChange}
              servingUnit={form.servingUnit}
              otherUnits={[
                form.servingUnit,
                ...(unitSelector?.variants ?? [])
                  .map((variant) => variant.serving_unit)
                  .filter((unit) => !parseNamedFoodPortion(unit)),
                ...(equivalents?.items.map(
                  (equivalent) => equivalent.serving_unit
                ) ?? []),
              ]}
              disabled={isSubmitting}
            />
          ) : null}

          {equivalents ? (
            <EquivalentsSection
              items={equivalents.items}
              onChange={equivalents.onChange}
              disabled={equivalents.disabled}
              textMuted={textMuted}
              accentColor={accentColor}
            />
          ) : null}

          {showAutoScaleNutrition ? (
            <View className="flex-row items-center justify-between mt-1.5">
              <Text className="text-text-secondary text-base">
                {t('foodForm.autoScaleNutrition', {
                  defaultValue: 'Auto Scale Nutrition',
                })}
              </Text>
              <Switch
                accessibilityLabel={t('foodForm.autoScaleNutrition', {
                  defaultValue: 'Auto Scale Nutrition',
                })}
                value={autoScaleNutrition}
                onValueChange={(value) => {
                  setHasTouchedAutoScale(true);
                  setAutoScaleNutrition(value);
                }}
              />
            </View>
          ) : null}

          {needsManualUpdate
            ? (() => {
                // AI eligibility for this swap. When true, the Convert with AI
                // button appears below the banner. The banner text itself is
                // unconditional now — the button is the affordance.
                const canAiConvert =
                  aiEstimatesAvailable &&
                  swapContext != null &&
                  trustedAnchor != null &&
                  shouldOfferAiConversion(
                    trustedAnchor.serving_unit,
                    form.servingUnit
                  );
                return (
                  <View className="mt-1.5 gap-2">
                    <View
                      className="rounded-lg px-3 py-3 flex-row items-center gap-2.5"
                      style={{ backgroundColor: infoBg }}
                    >
                      <Icon name="info-circle" size={18} color={infoText} />
                      <Text
                        className="text-sm font-medium flex-1"
                        style={{ color: infoText }}
                      >
                        {t('foodForm.manualUpdate.banner', {
                          defaultValue:
                            "Can't convert between units. Update nutrition values manually.",
                        })}
                      </Text>
                    </View>
                    {canAiConvert ? (
                      <TouchableOpacity
                        onPress={handleAiEstimate}
                        disabled={isEstimatingAi}
                        activeOpacity={0.7}
                        className={`bg-raised rounded-xl py-3 items-center justify-center ${isEstimatingAi ? 'opacity-50' : ''}`}
                      >
                        {isEstimatingAi ? (
                          <View className="flex-row items-center gap-2">
                            <ActivityIndicator
                              size="small"
                              color={textPrimary}
                            />
                            <Text className="text-text-primary font-semibold">
                              {t('foodForm.ai.estimating', {
                                defaultValue: 'Estimating…',
                              })}
                            </Text>
                          </View>
                        ) : (
                          <View className="flex-row items-center gap-2">
                            <Icon
                              name="sparkles"
                              size={16}
                              color={textPrimary}
                              style={androidSparkleStyle}
                            />
                            <Text className="text-text-primary font-semibold">
                              {t('foodForm.ai.convertWithAI', {
                                defaultValue: 'Convert with AI',
                              })}
                            </Text>
                          </View>
                        )}
                      </TouchableOpacity>
                    ) : null}
                  </View>
                );
              })()
            : null}

          {selectedUnitSelection?.variant.source === 'ai_estimate' &&
          selectedUnitSelection.variant.ai_confidence ? (
            <View
              className={`mt-1.5 rounded-lg p-3 ${
                aiBadgeBgClassByTone[
                  CONFIDENCE_TONES[
                    selectedUnitSelection.variant.ai_confidence as AiConfidence
                  ]
                ]
              }`}
            >
              <Text
                className="text-sm font-semibold"
                style={{
                  color:
                    aiTextColorByTone[
                      CONFIDENCE_TONES[
                        selectedUnitSelection.variant
                          .ai_confidence as AiConfidence
                      ]
                    ],
                }}
              >
                {localizeAiEstimateQuality(
                  t,
                  selectedUnitSelection.variant.ai_confidence as AiConfidence
                )}
              </Text>
            </View>
          ) : null}

          <View className="gap-1.5 mt-1.5">
            <Text className="text-text-primary text-sm font-bold">
              {t('foodForm.caloriesRequiredWithUnit', {
                defaultValue: 'Calories ({{unit}}) *',
                unit: energyUnitLabel(energyUnit, t),
              })}
            </Text>
            <FormInput
              ref={(node) => {
                fieldRefs.current.calories = node;
              }}
              placeholder="0"
              value={caloriesInput.text}
              onChangeText={(v) => {
                if (DECIMAL_INPUT_REGEX.test(v)) caloriesInput.onChangeText(v);
              }}
              keyboardType="decimal-pad"
            />
            {macroKcal !== null ? (
              <TouchableOpacity
                onPress={handleCalculateFromMacros}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel={t('foodForm.calculateFromMacros', {
                  defaultValue: 'Calculate from macros',
                })}
                className="self-start"
              >
                <Text className="text-sm font-semibold text-accent-primary">
                  {t('foodForm.calculateFromMacros', {
                    defaultValue: 'Calculate from macros',
                  })}
                </Text>
              </TouchableOpacity>
            ) : null}
            {(() => {
              const cal = parseDecimalInput(form.calories || '');
              const p = parseDecimalInput(form.protein || '');
              const c = parseDecimalInput(form.carbs || '');
              const fib = parseDecimalInput(form.fiber || '');
              const effectiveC =
                useNetCarbs && Number.isFinite(c)
                  ? toStoredTotalCarbs(
                      c,
                      Number.isFinite(fib) ? fib : 0,
                      'excluding_fiber'
                    )
                  : c;
              const f = parseDecimalInput(form.fat || '');
              const a = parseDecimalInput(form.alcoholG || '');
              const mismatch = macroCalorieMismatch({
                calories: Number.isFinite(cal) ? cal : null,
                protein: Number.isFinite(p) ? p : null,
                carbs: Number.isFinite(effectiveC) ? effectiveC : null,
                fat: Number.isFinite(f) ? f : null,
                alcohol: Number.isFinite(a) ? a : null,
              });
              if (!mismatch) return null;
              return (
                <Text className="text-xs text-amber-600 dark:text-amber-400">
                  {t('foodForm.macroCalorieMismatch', {
                    defaultValue:
                      'Entered energy does not match macros (~{{expected}} {{unit}}).',
                    expected: Math.round(
                      energyUnit === 'kJ'
                        ? mismatch.expectedKcal * 4.184
                        : mismatch.expectedKcal
                    ),
                    unit: energyUnitLabel(energyUnit, t),
                  })}
                </Text>
              );
            })()}
          </View>
          <View className="flex-row gap-3">
            {renderNumericField(
              t('nutrients.fat', { defaultValue: 'Fat' }),
              'fat',
              'g',
              false,
              'carbs'
            )}
            {renderNumericField(
              useNetCarbs
                ? t('nutrients.netCarbs', { defaultValue: 'Net Carbs' })
                : t('nutrients.carbs', { defaultValue: 'Carbs' }),
              'carbs',
              'g',
              false,
              'protein'
            )}
          </View>
          <View className="flex-row gap-3">
            {renderNumericField(
              t('nutrients.protein', { defaultValue: 'Protein' }),
              'protein',
              'g',
              false,
              'fiber'
            )}
            {renderNumericField(
              t('nutrients.fiber', { defaultValue: 'Fiber' }),
              'fiber',
              'g',
              false,
              showMoreNutrients ? 'saturatedFat' : undefined
            )}
          </View>
          <Button
            variant="ghost"
            onPress={() => setShowMoreNutrients((prev) => !prev)}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            className="self-start py-0 px-0"
            textClassName="text-sm"
          >
            <Text
              style={{ color: accentColor }}
              className="text-sm font-medium"
            >
              {showMoreNutrients
                ? t('foodNutrition.hideExtra', {
                    defaultValue: 'Hide extra nutrients ▴',
                  })
                : t('foodNutrition.showMore', {
                    defaultValue: 'Show more nutrients ▾',
                  })}
            </Text>
          </Button>

          {showMoreNutrients && (
            <>
              <View className="flex-row gap-3">
                {renderNumericField(
                  t('nutrients.saturatedFatLabel', {
                    defaultValue: 'Saturated Fat',
                  }),
                  'saturatedFat',
                  'g',
                  false,
                  'transFat'
                )}
                {renderNumericField(
                  t('nutrients.transFat', { defaultValue: 'Trans Fat' }),
                  'transFat',
                  'g',
                  false,
                  'cholesterol'
                )}
              </View>
              <View className="flex-row gap-3">
                {renderNumericField(
                  t('nutrients.cholesterol', { defaultValue: 'Cholesterol' }),
                  'cholesterol',
                  'mg',
                  false,
                  'sodium'
                )}
                {renderSodiumField()}
              </View>
              <View className="flex-row gap-3">
                {renderNumericField(
                  t('nutrients.sugars', { defaultValue: 'Sugars' }),
                  'sugars',
                  'g',
                  false,
                  'calcium'
                )}
                {renderNumericField(
                  t('nutrients.calcium', { defaultValue: 'Calcium' }),
                  'calcium',
                  'mg',
                  false,
                  'iron'
                )}
              </View>
              <View className="flex-row gap-3">
                {renderNumericField(
                  t('nutrients.iron', { defaultValue: 'Iron' }),
                  'iron',
                  'mg',
                  false,
                  'vitaminA'
                )}
                {renderNumericField(
                  t('nutrients.vitaminA', { defaultValue: 'Vitamin A' }),
                  'vitaminA',
                  'mcg',
                  false,
                  'vitaminC'
                )}
              </View>
              <View className="flex-row gap-3">
                {renderNumericField(
                  t('nutrients.vitaminC', { defaultValue: 'Vitamin C' }),
                  'vitaminC',
                  'mg',
                  false,
                  'potassium'
                )}
                {renderNumericField(
                  t('nutrients.potassium', { defaultValue: 'Potassium' }),
                  'potassium',
                  'mg',
                  false,
                  'caffeineMg'
                )}
              </View>
              <View className="flex-row gap-3">
                {renderNumericField(
                  t('nutrients.caffeine', { defaultValue: 'Caffeine' }),
                  'caffeineMg',
                  'mg',
                  false,
                  'waterMl'
                )}
                {renderNumericField(
                  t('nutrients.waterContent', {
                    defaultValue: 'Water Content',
                  }),
                  'waterMl',
                  'ml',
                  false,
                  'alcoholG'
                )}
              </View>
              <View className="flex-row gap-3">
                {renderNumericField(
                  t('nutrients.alcohol', { defaultValue: 'Alcohol' }),
                  'alcoholG',
                  'g',
                  false,
                  'addedSugars'
                )}
                {renderNumericField(
                  t('nutrients.addedSugars', { defaultValue: 'Added Sugars' }),
                  'addedSugars',
                  'g'
                )}
              </View>
              {Array.from(
                { length: Math.ceil(customNutrientDefs.length / 2) },
                (_, rowIndex) => {
                  const first = customNutrientDefs[rowIndex * 2];
                  const second = customNutrientDefs[rowIndex * 2 + 1];
                  return (
                    <View key={first.name} className="flex-row gap-3">
                      <View className="gap-1.5 flex-1">
                        <Text className="text-text-secondary text-sm font-medium">
                          {first.name}
                          {first.unit ? ` (${first.unit})` : ''}
                        </Text>
                        <FormInput
                          placeholder="0"
                          value={customNutrientForm[first.name] ?? ''}
                          onChangeText={(v) =>
                            updateCustomNutrient(first.name, v)
                          }
                          keyboardType="decimal-pad"
                        />
                      </View>
                      {second ? (
                        <View className="gap-1.5 flex-1">
                          <Text className="text-text-secondary text-sm font-medium">
                            {second.name}
                            {second.unit ? ` (${second.unit})` : ''}
                          </Text>
                          <FormInput
                            placeholder="0"
                            value={customNutrientForm[second.name] ?? ''}
                            onChangeText={(v) =>
                              updateCustomNutrient(second.name, v)
                            }
                            keyboardType="decimal-pad"
                          />
                        </View>
                      ) : (
                        <View className="flex-1" />
                      )}
                    </View>
                  );
                }
              )}
            </>
          )}
        </View>

        {/*
          After the nutrition fields, not before them: those are the point of
          this form, and a long recipe ahead of them would push them off-screen.
        */}
        {showNotes ? (
          <View className="mt-4">
            <NutriScoreCategoryField
              value={form.nutriScoreCategory}
              onSelect={(value) => update('nutriScoreCategory', value)}
            />
            <MarkdownNotesField
              images={noteImages}
              value={form.notes}
              onCommit={(text) => update('notes', text)}
              label={t('foodForm.notes', { defaultValue: 'Notes' })}
              placeholder={t('foodForm.notesPlaceholder', {
                defaultValue:
                  'e.g. White rice, double chicken, no beans (supports markdown)',
              })}
            />
          </View>
        ) : null}

        {children}

        {/* Submit */}
        {!hideSubmitButton && (
          <Button
            variant="primary"
            className="mt-2"
            loading={isSubmitting}
            disabled={isSubmitting || submitDisabled}
            onPress={handleSubmitPress}
          >
            {resolvedSubmitLabel}
          </Button>
        )}
      </ScrollView>
      <FoodUnitAmountSheet
        name={newUnitName}
        unitLabel={getFoodPortionUnit(form.servingUnit) ?? ''}
        allowSkip
        onSave={saveTypedUnit}
        onSkip={() => {
          if (newUnitName !== null) applyBlankTypedUnit(newUnitName);
        }}
        onClose={() => setNewUnitName(null)}
      />
    </KeyboardAvoidingView>
  );
};

export default FoodForm;
