import type React from 'react';
import { formatQuantityUnit } from '@/utils/formatQuantityUnit';
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NumericInput } from '@/components/NumericInput';
import { TimeInput } from '@/components/ui/TimeInput';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { Plus, X, Edit, Link2, Clock } from 'lucide-react';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { usePreferences } from '@/contexts/PreferencesContext';
import { toast } from '@/hooks/use-toast';
import { warn, error } from '@/utils/logging';
import type { Food, FoodVariant, GlycemicIndex } from '@/types/food';
import type { Meal, MealFood, MealPayload } from '@/types/meal';
import { computeMealFullRecipeTotals } from '@/utils/mealRecipeTotals';
import FoodUnitSelector from '@/components/FoodUnitSelector';
import FoodSearchDialog from './FoodSearch/FoodSearchDialog';
import MealUnitSelector from '@/pages/Foods/MealUnitSelector';
import LinkedMealPreviewDialog from './LinkedMealPreviewDialog';
import { useQueryClient } from '@tanstack/react-query';
import {
  toDisplayCarbs,
  toHourMinute,
  userHourMinute,
  MEAL_SERVING_PRECISION,
  MEAL_SERVING_UNITS,
  type MealServingUnit,
  importedLineAmount,
  calculateMealIngredientsWeightGrams,
  convertMealPortionOnUnitSwitch,
  convertMealWeight,
  formatMealWeightInput,
  isMealWeightUnit,
  isSameMealWeightInput,
  mealLoggingUnitOptions,
  preferredMealWeightUnit,
  resolveMealBatchWeight,
  roundMealWeightForDisplay,
} from '@workspace/shared';
import { useFoodLoggingPreferences } from '@/hooks/Settings/useFoodLoggingPreferences';
import { useOnChange } from '@/hooks/useOnChange';
import {
  mealViewOptions,
  useCreateMealMutation,
  useUpdateMealMutation,
} from '@/hooks/Foods/useMeals';
import {
  foodNameLookupOptions,
  useCreateFoodDatabaseItemMutation,
} from '@/hooks/Foods/useFoods';
import {
  getNutrientMetadata,
  formatNutrientValue,
} from '@/utils/nutrientUtils';
import {
  foodEntryMealDetailsOptions,
  useCreateFoodEntryMealMutation,
  useUpdateFoodEntryMealMutation,
} from '@/hooks/Diary/useFoodEntries';
import { Textarea } from '@/components/ui/textarea';
import { MarkdownEditor } from '@/components/ui/MarkdownEditor';
import { MarkdownView } from '@/components/ui/MarkdownView';
import { RecipeDetailsEditor } from '@/components/recipes/RecipeDetailsEditor';
import { ImportedIngredientsPanel } from '@/components/recipes/ImportedIngredientsPanel';
import { PausedRecipeNotice } from '@/components/recipes/PausedRecipeNotice';
import { MealMacroBars } from '@/components/recipes/MealMacroBars';
import {
  emptyRecipeDraft,
  recipeDraftFromMeal,
  recipeDraftToFields,
  type RecipeDraft,
  type RecipeDraftError,
  type ImportedRecipe,
  type ImportedRecipeIngredient,
} from '@workspace/shared';
import { usableFoodImages } from '@/utils/foodImages';
import { resolveFoodImageSrc } from '@/utils/foodImages';
import { FoodImagePicker } from './FoodSearch/FoodImagePicker';
import {
  splitPickerImages,
  toSavedImages,
  type PickerImage,
} from '@/utils/imagePickerItems';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

/** Where a matched import line starts in a linked meal's amount selector. */
function importedMealAmount(
  line: ImportedRecipeIngredient | null,
  meal: Meal
): { quantity: number; unit: string } | null {
  if (!line || line.quantity == null || !(line.quantity > 0)) return null;
  // A bare count ("2 portions") is that many servings of the meal.
  if (!line.unit) return { quantity: line.quantity, unit: 'serving' };
  const unit = meal.serving_unit || 'serving';
  const quantity = importedLineAmount(line, {
    serving_size: meal.serving_size || 1,
    serving_unit: unit,
  });
  return quantity == null ? null : { quantity, unit };
}

interface MealBuilderProps {
  mealId?: string; // Optional: if editing an existing meal template
  duplicateFromMealId?: string; // Optional: seed a NEW meal from an existing one (Duplicate action)
  onCancel?: () => void;
  onIngredientsDirtyChange?: (dirty: boolean) => void;
  onIngredientsLoadedChange?: (loaded: boolean) => void;
  initialFoods?: MealFood[]; // New prop for food diary entries
  initialMealName?: string;
  initialDescription?: string;
  initialNotes?: string;
  source?: 'meal-management' | 'food-diary'; // New prop to differentiate context
  foodEntryId?: string; // ID of the FoodEntryMeal when editing a logged meal
  foodEntryDate?: string; // New prop for food diary editing
  foodEntryMealType?: string; // New prop for food diary editing
  initialServingSize?: number;
  initialServingUnit?: string;
  initialTotalServings?: number | null;
  initialConsumedQuantity?: number | null;
  initialTotalAmount?: number | null;
  // May be async: the diary edit dialog persists staged entry photos here, so
  // callers must await it rather than floating the promise.
  // `loggedMealId` is the diary meal a new food-diary log created.
  onSave?: (loggedMealId?: string) => void | Promise<void>;
  initialEntryTime?: string | null;
  showRecipeBook?: boolean;
  /** Tags used on the person's other meals, offered in the recipe editor. */
  recipeTagSuggestions?: readonly string[];
  /** A recipe read from a web page, text or a photo: pre-fills a new meal and
   * lists its ingredient lines to match to foods. */
  importedRecipe?: ImportedRecipe;
}

/**
 * Long-form labels for the shared meal unit list, which carries bare keys.
 * The English text is the i18n default, so an untranslated locale still reads.
 */
const MEAL_SERVING_UNIT_LABELS: Record<MealServingUnit, string> = {
  serving: 'serving',
  g: 'grams (g)',
  ml: 'milliliters (ml)',
  oz: 'ounces (oz)',
  cup: 'cup',
  tbsp: 'tablespoon (tbsp)',
  tsp: 'teaspoon (tsp)',
  piece: 'piece',
};

// Only ingredient identities and amounts govern source nutrition sync. Keep
// ordinary meal metadata and diary serving controls outside this comparison.
const ingredientSignature = (foods: MealFood[]) =>
  JSON.stringify(
    foods.map((food) => ({
      foodId: food.food_id ?? null,
      variantId: food.variant_id ?? null,
      childMealId: food.child_meal_id ?? null,
      quantity: food.quantity,
      unit: food.unit,
    }))
  );

const RECIPE_ERROR_DEFAULTS: Record<RecipeDraftError, string> = {
  prepMinutes: 'Prep time must be a whole number of minutes, up to a week.',
  cookMinutes: 'Cook time must be a whole number of minutes, up to a week.',
  sourceUrl: 'The source link must start with http:// or https://.',
  timer: 'A step timer must be a number of minutes, up to a day.',
  steps: 'One of the recipe steps is too long, or there are too many steps.',
};

const MealBuilder: React.FC<MealBuilderProps> = ({
  mealId,
  duplicateFromMealId,
  onCancel,
  onIngredientsDirtyChange,
  onIngredientsLoadedChange,
  initialFoods,
  initialMealName,
  initialDescription,
  initialNotes,
  source = 'meal-management', // Default to meal-management
  foodEntryId, // Using foodEntryId here as the actual ID of the FoodEntryMeal
  foodEntryDate,
  foodEntryMealType,
  initialServingSize,
  initialServingUnit,
  initialTotalServings,
  initialConsumedQuantity,
  initialTotalAmount,
  onSave,
  initialEntryTime,
  showRecipeBook = true,
  recipeTagSuggestions,
  importedRecipe,
}) => {
  const { activeUserId } = useActiveUser();
  const {
    loggingLevel,
    nutrientDisplayPreferences,
    energyUnit,
    convertEnergy,
    timezone,
    showNetCarbs,
  } = usePreferences();
  const { foodServingUnit } = useFoodLoggingPreferences();
  const { t } = useTranslation();

  const getEnergyUnitString = (unit: 'kcal' | 'kJ'): string => {
    return unit === 'kcal'
      ? t('common.kcalUnit', 'kcal')
      : t('common.kJUnit', 'kJ');
  };

  const quickInfoPreferences =
    nutrientDisplayPreferences.find(
      (p) => p.view_group === 'quick_info' && p.platform === 'desktop' // Assuming dialog is primarily desktop-like or responsive enough
    ) || nutrientDisplayPreferences.find((p) => p.view_group === 'quick_info');

  const visibleNutrients = useMemo(
    () =>
      quickInfoPreferences
        ? quickInfoPreferences.visible_nutrients
        : ['calories', 'protein', 'carbs', 'fat'],
    [quickInfoPreferences]
  );
  const [mealName, setMealName] = useState(
    initialMealName || importedRecipe?.name || ''
  );
  // One ordered list of saved images and staged files, so the user can drag a
  // new photo ahead of an existing one before saving.
  const [mealImageItems, setMealImageItems] = useState<PickerImage[]>(() =>
    importedRecipe?.imageUrl ? toSavedImages([importedRecipe.imageUrl]) : []
  );
  const [mealDescription, setMealDescription] = useState(
    initialDescription || importedRecipe?.description || ''
  );
  const [mealNotes, setMealNotes] = useState(initialNotes || '');
  // Steps, times, tags and source: only saved meals carry them, never a
  // logged diary meal.
  const [initialRecipe, setInitialRecipe] = useState<RecipeDraft>(() =>
    importedRecipe
      ? recipeDraftFromMeal({
          prep_minutes: importedRecipe.prepMinutes,
          cook_minutes: importedRecipe.cookMinutes,
          source_url: importedRecipe.sourceUrl,
          tags: importedRecipe.tags,
          recipe_steps: importedRecipe.steps,
        })
      : emptyRecipeDraft()
  );
  const [recipeDraft, setRecipeDraft] = useState(initialRecipe);
  // A feature refresh can unmount the editor before the user commits a tag.
  const [pendingRecipeTag, setPendingRecipeTag] = useState('');
  // The imported recipe's ingredient lines not matched to a food yet, and the
  // one being matched now (its name searches, its amount fills the selector).
  const [ingredientsToMatch, setIngredientsToMatch] = useState<
    ImportedRecipeIngredient[]
  >(() => importedRecipe?.ingredients ?? []);
  const [matchingIngredient, setMatchingIngredient] =
    useState<ImportedRecipeIngredient | null>(null);
  // The parent template's own note, shown read-only while logging it. Kept
  // apart from `mealNotes` on purpose: copying a recipe into every logged
  // occasion duplicates it and lets the two drift.
  const [templateNotes, setTemplateNotes] = useState<string | null>(null);
  // The template's own photos, so image references inside `templateNotes`
  // resolve. Separate from `mealImageItems`, which is the editable set and is
  // not populated at all when editing a logged meal.
  const [templateImages, setTemplateImages] = useState<readonly string[]>([]);
  // Saved photos only — a staged file has no server path for a note to link to.
  const savedMealImageOptions = useMemo(
    () =>
      mealImageItems.flatMap((item) => {
        if (item.kind !== 'saved') return [];
        const src = resolveFoodImageSrc(item.path);
        return src ? [{ path: src, src }] : [];
      }),
    [mealImageItems]
  );

  const [entryTime, setEntryTime] = useState<string>(
    toHourMinute(initialEntryTime) || ''
  );
  const [isPublic, setIsPublic] = useState(false);
  const [servingSize, setServingSize] = useState<string>(
    initialServingSize?.toString() || '1'
  ); // Use string for input handling
  const [servingUnit, setServingUnit] = useState<string>(
    initialServingUnit || 'serving'
  );
  // How much of the dish goes in the diary, in servingUnit.
  const [consumedQuantity, setConsumedQuantity] = useState<string>(
    initialConsumedQuantity?.toString() || '1'
  );
  // total_servings = how many portions the recipe yields (denominator alongside
  // serving_size in the uniform multiplier: quantity / (serving_size × total_servings)).
  // For serving-unit meals, this is what the user types directly.
  const [totalServings, setTotalServings] = useState<string>(
    initialTotalServings?.toString() ||
      (importedRecipe?.servings ? String(importedRecipe.servings) : '1')
  );
  // For non-serving units we ask the user for the BATCH amount (more natural
  // mental model: "I made 2000 ml") and derive total_servings on save as
  // totalAmount / servingSize.
  const [totalAmountText, setTotalAmountText] = useState<string>(
    initialTotalAmount?.toString() ||
      initialTotalServings?.toString() ||
      (importedRecipe?.servings ? String(importedRecipe.servings) : '1')
  );
  // Nutrition view toggle. Meal-management defaults to per-serving (matches
  // mobile MealDetailScreen); diary mode with an inline yield defaults to
  // "Logged" — the portion actually going into the diary.
  const [nutritionView, setNutritionView] = useState<
    'logged' | 'perServing' | 'total'
  >(source === 'food-diary' ? 'logged' : 'perServing');
  const [mealFoods, setMealFoods] = useState<MealFood[]>(initialFoods || []);
  const [savedIngredientSignature, setSavedIngredientSignature] = useState<
    string | null
  >(null);
  const [mealLoadFailed, setMealLoadFailed] = useState(false);
  const [mealLoadRetry, setMealLoadRetry] = useState(0);
  const ingredientsLoaded =
    source !== 'meal-management' ||
    !mealId ||
    savedIngredientSignature !== null;
  const currentIngredientSignature = ingredientSignature(mealFoods);
  useEffect(() => {
    onIngredientsDirtyChange?.(
      !!mealId &&
        savedIngredientSignature !== null &&
        currentIngredientSignature !== savedIngredientSignature
    );
    onIngredientsLoadedChange?.(ingredientsLoaded);
  }, [
    mealId,
    savedIngredientSignature,
    currentIngredientSignature,
    onIngredientsDirtyChange,
    onIngredientsLoadedChange,
    ingredientsLoaded,
  ]);
  const [isFoodUnitSelectorOpen, setIsFoodUnitSelectorOpen] = useState(false);
  const [showFoodSearchDialog, setShowFoodSearchDialog] = useState(false);
  const [selectedFoodForUnitSelection, setSelectedFoodForUnitSelection] =
    useState<Food | null>(null);
  const [editingMealFood, setEditingMealFood] = useState<{
    mealFood: MealFood;
    index: number;
  } | null>(null);
  // Linked-sub-meal ingredient flow. A meal ingredient reuses MealUnitSelector
  // (quantity/unit picker) instead of FoodUnitSelector, and edits/preview need
  // the full child Meal (not just the row's cached snapshot).
  const [isMealUnitSelectorOpen, setIsMealUnitSelectorOpen] = useState(false);
  const [
    selectedMealForQuantitySelection,
    setSelectedMealForQuantitySelection,
  ] = useState<Meal | null>(null);
  const [editingMealComponent, setEditingMealComponent] = useState<{
    mealFood: MealFood;
    index: number;
  } | null>(null);
  const [viewingLinkedMealId, setViewingLinkedMealId] = useState<string | null>(
    null
  );
  // State to hold template info for scaling logic in food diary context
  const [templateInfo, setTemplateInfo] = useState<{
    id: string | null;
    size: number;
    unit: string;
    total_servings: number;
    legacy_serving_unit_math: boolean;
    has_server_scaling: boolean;
  }>({
    id: null,
    size: 1,
    unit: 'serving',
    total_servings: 1,
    legacy_serving_unit_math: false,
    has_server_scaling: false,
  });
  const [batchWeightSource, setBatchWeightSource] = useState<
    'template' | 'ingredients' | 'custom' | 'entry'
  >(foodEntryId ? 'entry' : 'template');
  const [diaryYieldKnown, setDiaryYieldKnown] = useState(
    !(source === 'food-diary' && Boolean(foodEntryId))
  );
  const [diaryTemplateYieldUnavailable, setDiaryTemplateYieldUnavailable] =
    useState(
      source === 'food-diary' &&
        Boolean(foodEntryId) &&
        initialTotalServings === null
    );
  const [templateYieldRetryError, setTemplateYieldRetryError] = useState(false);
  const [retryingTemplateYield, setRetryingTemplateYield] = useState(false);
  const queryClient = useQueryClient();

  const { mutateAsync: updateMeal } = useUpdateMealMutation();
  const { mutateAsync: createMeal } = useCreateMealMutation();
  const { mutateAsync: createFoodDatabaseItem } =
    useCreateFoodDatabaseItemMutation();
  const { mutateAsync: createFoodEntryMeal } = useCreateFoodEntryMealMutation();
  const { mutateAsync: updateFoodEntryMeal } = useUpdateFoodEntryMealMutation();
  // Tracks which source (meal/entry) has already seeded the form, so the load
  // effect seeds once per source and does NOT re-run when an unrelated
  // dependency changes (language, logging level, a new initialFoods array
  // reference, etc.), which would otherwise wipe the user's in-progress edits.
  // A ref (not state) so updating it neither triggers a render nor needs to be
  // an effect dependency.
  const loadedIdRef = useRef<string | null>(null);
  const yieldEditedRef = useRef(false);
  const entrySnapshotRef = useRef<{
    unit: string;
    total: number | null;
  } | null>(null);
  const retainedBatchWeightRef = useRef<{
    grams: number;
    source: 'template' | 'ingredients' | 'custom' | 'entry';
  } | null>(null);
  const retainedNonWeightYieldRef = useRef<{
    unit: string;
    total: number;
  } | null>(null);
  // String value (not the `t` function) so it is referentially stable across
  // renders. It only changes when the active language changes, and even then
  // the loadedId guard below prevents a re-seed.
  const copySuffix = t('mealManagement.copySuffix', '(copy)');
  useEffect(() => {
    const fetchMealData = async () => {
      if (!activeUserId) return;

      // Duplicate reuses the edit fetch/seed path: read the source meal, then
      // override name + privacy. mealId stays undefined, so the save routes
      // through createMeal and assigns fresh meal/meal_food ids, leaving the
      // original untouched (no server change needed). createMeal has no name
      // dedup, so there is no barcode-style trap to avoid here.
      const sourceMealId = mealId ?? duplicateFromMealId;
      const isDuplicate = !mealId && !!duplicateFromMealId;
      if (source === 'meal-management' && sourceMealId) {
        if (mealId) {
          setSavedIngredientSignature(null);
          setMealLoadFailed(false);
        }
        try {
          const meal = await queryClient.fetchQuery(
            mealViewOptions(sourceMealId)
          );
          if (meal) {
            setMealName(isDuplicate ? `${meal.name} ${copySuffix}` : meal.name);
            setMealImageItems(toSavedImages(meal.images));
            setMealDescription(meal.description || '');
            setMealNotes(meal.notes || '');
            const savedRecipe = recipeDraftFromMeal(meal);
            setInitialRecipe(savedRecipe);
            setRecipeDraft(savedRecipe);
            setPendingRecipeTag('');
            // A duplicate is always a fresh private meal owned by the current
            // user, even when cloning a Public, Family, or System meal.
            setIsPublic(isDuplicate ? false : meal.is_public || false);
            const loadedServingSize = meal.serving_size ?? 1;
            const loadedTotalServings = meal.total_servings ?? 1;
            setServingSize(loadedServingSize.toString());
            setServingUnit(meal.serving_unit || 'serving');
            setTotalServings(loadedTotalServings.toString());
            // Batch amount = serving_size × total_servings (the natural
            // "I made 2000 ml" value for non-serving meals). toPrecision(15)
            // strips IEEE 754 artifacts (e.g. 1000 * 4.015 → 4014.99999…)
            // without losing real precision — doubles hold ~15-17 sig digits.
            setTotalAmountText(
              Number(
                (loadedServingSize * loadedTotalServings).toPrecision(15)
              ).toString()
            );
            setMealFoods(meal.foods || []);
            if (mealId)
              setSavedIngredientSignature(
                ingredientSignature(meal.foods || [])
              );
          } else if (mealId) setMealLoadFailed(true);
        } catch (err) {
          error(loggingLevel, 'Failed to fetch meal for editing:', err);
          if (mealId) setMealLoadFailed(true);
        }
      } else if (source === 'food-diary' && foodEntryId) {
        // Use foodEntryId for food-diary editing
        try {
          const loggedMeal = await queryClient.fetchQuery(
            foodEntryMealDetailsOptions(foodEntryId)
          );
          if (loggedMeal) {
            const quantity = loggedMeal.quantity || 1;
            const entryUnit = loggedMeal.unit || 'serving';
            setMealName(loggedMeal.name);
            setMealDescription(loggedMeal.description || '');
            setMealNotes(loggedMeal.notes || '');
            setTemplateNotes(loggedMeal.meal_notes || null);
            setTemplateImages(usableFoodImages(loggedMeal.meal_images));
            setConsumedQuantity(quantity.toString());
            setServingUnit(entryUnit);

            setMealFoods(loggedMeal.foods || []);

            const snapshotTotal = loggedMeal.entry_total_servings ?? null;
            entrySnapshotRef.current = {
              unit: entryUnit,
              total: snapshotTotal,
            };

            // Fallback for pre-migration entries without snapshotted yield:
            // template-less entries (ad-hoc logs, grouped photo logs) have no
            // whole-dish record at all, so seeding the yield from the consumed
            // amount preserves the 1.0 server multiplier on unchanged saves.
            const immediateTotal =
              snapshotTotal !== null
                ? snapshotTotal
                : !loggedMeal.meal_template_id
                  ? quantity
                  : null;

            const needsTemplateYield = Boolean(
              loggedMeal.meal_template_id &&
              snapshotTotal === null &&
              !(
                loggedMeal.legacy_serving_unit_math === true &&
                entryUnit === 'serving'
              )
            );
            setDiaryYieldKnown(!needsTemplateYield);
            setDiaryTemplateYieldUnavailable(needsTemplateYield);

            // Seed link, legacy flag, and snapshotted portion fields before
            // the optional template metadata fetch so saving or switching units
            // while that request is pending cannot drop meal_template_id or
            // overwrite user edits when the fetch resolves.
            setTemplateInfo({
              id: loggedMeal.meal_template_id || null,
              size: 1,
              unit: entryUnit,
              total_servings: immediateTotal ?? quantity,
              legacy_serving_unit_math:
                loggedMeal.legacy_serving_unit_math === true,
              has_server_scaling: Boolean(
                loggedMeal.meal_template_id ||
                (snapshotTotal !== null && snapshotTotal > 0)
              ),
            });
            setBatchWeightSource('entry');
            setServingSize('1');
            if (immediateTotal !== null) {
              setTotalServings(immediateTotal.toString());
              if (entryUnit !== 'serving') {
                setTotalAmountText(immediateTotal.toString());
              }
            }

            if (loggedMeal.meal_template_id) {
              let loadedTemplate: Meal | null = null;
              try {
                loadedTemplate =
                  (await queryClient.fetchQuery(
                    mealViewOptions(loggedMeal.meal_template_id)
                  )) ?? null;
              } catch (err) {
                warn(
                  loggingLevel,
                  'Failed to fetch meal template for logged meal:',
                  err
                );
              }

              if (loadedTemplate) {
                const templateYield =
                  loadedTemplate.serving_unit === 'serving'
                    ? loadedTemplate.total_servings || 1
                    : (loadedTemplate.serving_size || 1) *
                      (loadedTemplate.total_servings || 1);

                setTemplateInfo((prev) => ({
                  ...prev,
                  id: loggedMeal.meal_template_id || prev.id,
                  size: loadedTemplate.serving_size || 1,
                  unit: loadedTemplate.serving_unit || prev.unit,
                  total_servings:
                    loadedTemplate.total_servings || prev.total_servings,
                }));
                setDiaryYieldKnown(true);
                setDiaryTemplateYieldUnavailable(false);
                setTemplateYieldRetryError(false);

                if (snapshotTotal === null && !yieldEditedRef.current) {
                  setTotalServings(templateYield.toString());
                  if (entryUnit !== 'serving') {
                    setTotalAmountText(templateYield.toString());
                  }
                }
              } else {
                if (needsTemplateYield) {
                  setTemplateYieldRetryError(true);
                }
                if (snapshotTotal === null && !yieldEditedRef.current) {
                  setTotalServings('1');
                  if (entryUnit !== 'serving') {
                    setTotalAmountText('1');
                  }
                }
              }
            }
          } else if (initialFoods) {
            setDiaryYieldKnown(true);
          }
        } catch (err) {
          error(
            loggingLevel,
            `Failed to fetch logged meal with components for foodEntryId ${foodEntryId}:`,
            err
          );
        }
      } else if (source === 'food-diary' && !foodEntryId && mealId) {
        // NEW: Fetch template for logging new meal
        try {
          const meal = await queryClient.fetchQuery(mealViewOptions(mealId));
          if (meal) {
            setMealName(meal.name);
            setMealImageItems(toSavedImages(meal.images));
            setMealDescription(meal.description || '');
            setTemplateNotes(meal.notes || null);
            setTemplateImages(usableFoodImages(meal.images));
            setIsPublic(false); // Logged meals are personal copies
            setConsumedQuantity(meal.serving_size?.toString() || '1');
            setServingSize(meal.serving_size?.toString() || '1');
            setServingUnit(meal.serving_unit || 'serving');
            setTotalServings(meal.total_servings?.toString() || '1');
            if (meal.serving_unit !== 'serving') {
              const totalAmt =
                (meal.serving_size || 1) * (meal.total_servings || 1);
              setTotalAmountText(totalAmt.toString());
            }
            setMealFoods(meal.foods || []);
            //Include units and size to be used in Diary context
            setTemplateInfo({
              id: mealId,
              size: meal.serving_size || 1,
              unit: meal.serving_unit || 'serving',
              total_servings: meal.total_servings || 1,
              legacy_serving_unit_math: false,
              has_server_scaling: true,
            });
            setBatchWeightSource('template');
            setDiaryYieldKnown(true);
            setDiaryTemplateYieldUnavailable(false);
            setTemplateYieldRetryError(false);
          }
        } catch (err) {
          error(
            loggingLevel,
            'Failed to fetch meal template for logging:',
            err
          );
        }
      } else if (initialFoods) {
        setDiaryYieldKnown(true);
        setDiaryTemplateYieldUnavailable(false);
        setTemplateYieldRetryError(false);
        // For new food-diary entries or when initialFoods are pre-loaded
        setMealFoods(initialFoods);
        setMealName(initialMealName || foodEntryMealType || 'Logged Meal');
        setMealDescription(initialDescription || '');
        setMealNotes(initialNotes || '');
        // Set template info based on props for scaling logic, defaults to 1 serving otherwise
        const initialSize = initialServingSize || 1;
        const initialUnit = initialServingUnit || 'serving';
        setTemplateInfo({
          id: null,
          size: initialSize,
          unit: initialUnit,
          total_servings: 1,
          legacy_serving_unit_math: false,
          has_server_scaling: false,
        });
        // Also ensure state logic respects props if re-mounted or updated, but initial state handles first render.
        // If we want to support prop updates:
        if (initialServingSize) setServingSize(initialServingSize.toString());
        if (initialServingUnit) setServingUnit(initialServingUnit);
      }
    };
    // Stable identity of the source to seed from. UUIDs never collide with the
    // 'initial' sentinel used for the prop-seeded (food-diary quick-add) path.
    const currentId =
      mealId ??
      duplicateFromMealId ??
      foodEntryId ??
      (initialFoods ? 'initial' : null);
    if (activeUserId && currentId && loadedIdRef.current !== currentId) {
      // Mark as seeded before the async fetch so a re-render mid-fetch does not
      // kick off a second seed for the same source.
      loadedIdRef.current = currentId;
      yieldEditedRef.current = false;
      entrySnapshotRef.current = null;
      retainedBatchWeightRef.current = null;
      retainedNonWeightYieldRef.current = null;
      fetchMealData();
    }
  }, [
    mealId,
    duplicateFromMealId,
    copySuffix,
    activeUserId,
    loggingLevel,
    source,
    initialFoods,
    initialMealName,
    initialDescription,
    initialNotes,
    foodEntryId,
    foodEntryMealType,
    initialServingSize,
    initialServingUnit,
    queryClient,
    mealLoadRetry,
  ]);

  const handleAddFoodToMeal = (food: Food) => {
    setSelectedFoodForUnitSelection(food);
    setEditingMealFood(null); // Clear editing state when adding new food
    setIsFoodUnitSelectorOpen(true);
  };

  const handleAddMealToMeal = (meal: Meal) => {
    if (mealId && meal.id === mealId) {
      toast({
        title: t('mealBuilder.errorTitle', 'Error'),
        description: t(
          'mealBuilder.cannotAddSelfAsIngredient',
          'A meal cannot contain itself.'
        ),
        variant: 'destructive',
      });
      return;
    }
    setSelectedMealForQuantitySelection(meal);
    setEditingMealComponent(null);
    setIsMealUnitSelectorOpen(true);
  };

  const handleEditMealComponentInMeal = async (index: number) => {
    const component = mealFoods[index];
    if (!component?.child_meal_id) return;
    try {
      const fullMeal = await queryClient.fetchQuery(
        mealViewOptions(component.child_meal_id)
      );
      if (!fullMeal) return;
      setSelectedMealForQuantitySelection(fullMeal);
      setEditingMealComponent({ mealFood: component, index });
      setIsMealUnitSelectorOpen(true);
    } catch (err) {
      error(loggingLevel, 'Failed to fetch linked meal for editing:', err);
    }
  };

  const handleMealQuantitySelected = (
    meal: Meal,
    quantity: number,
    unit: string
  ) => {
    const totals = computeMealFullRecipeTotals(meal);
    const isServingUnitMismatch =
      unit === 'serving' &&
      meal.serving_unit &&
      meal.serving_unit !== 'serving';
    const resolvedQuantity = isServingUnitMismatch
      ? quantity * (meal.serving_size || 1)
      : quantity;
    const resolvedUnit = isServingUnitMismatch
      ? meal.serving_unit || 'serving'
      : unit;

    const updatedComponent: MealFood = {
      item_type: 'meal',
      child_meal_id: meal.id,
      child_meal_name: meal.name,
      child_meal_serving_size: meal.serving_size,
      child_meal_serving_unit: meal.serving_unit,
      child_meal_total_servings: meal.total_servings,
      food_name: meal.name,
      quantity: resolvedQuantity,
      unit: resolvedUnit,
      serving_size: (meal.serving_size || 1) * (meal.total_servings || 1),
      serving_unit: meal.serving_unit,
      ...totals,
    };

    if (editingMealComponent) {
      setMealFoods((prev) => {
        const next = [...prev];
        next[editingMealComponent.index] = updatedComponent;
        return next;
      });
    } else {
      setMealFoods((prev) => [...prev, updatedComponent]);
    }
    toast({
      title: t('mealBuilder.successTitle', 'Success'),
      description: t('mealBuilder.mealAddedToMeal', {
        name: meal.name,
        defaultValue: `${meal.name} added to meal.`,
      }),
    });

    if (matchingIngredient && !editingMealComponent) {
      const matched = matchingIngredient;
      setIngredientsToMatch((prev) => prev.filter((i) => i !== matched));
      setMatchingIngredient(null);
    }
    setIsMealUnitSelectorOpen(false);
    setSelectedMealForQuantitySelection(null);
    setEditingMealComponent(null);
  };

  const handleEditFoodInMeal = (index: number) => {
    const mealFoodToEdit = mealFoods[index];
    if (mealFoodToEdit?.item_type === 'meal') {
      handleEditMealComponentInMeal(index);
      return;
    }
    if (mealFoodToEdit) {
      // Create a dummy Food object for FoodUnitSelector
      const defaultVariant: FoodVariant = {
        id: mealFoodToEdit.variant_id,
        serving_size: mealFoodToEdit.serving_size || 100,
        serving_unit: mealFoodToEdit.serving_unit || mealFoodToEdit.unit || 'g',
        calories: mealFoodToEdit.calories || 0,
        protein: mealFoodToEdit.protein || 0,
        carbs: mealFoodToEdit.carbs || 0,
        fat: mealFoodToEdit.fat || 0,
        saturated_fat: mealFoodToEdit.saturated_fat,
        polyunsaturated_fat: mealFoodToEdit.polyunsaturated_fat,
        monounsaturated_fat: mealFoodToEdit.monounsaturated_fat,
        trans_fat: mealFoodToEdit.trans_fat,
        cholesterol: mealFoodToEdit.cholesterol,
        sodium: mealFoodToEdit.sodium,
        potassium: mealFoodToEdit.potassium,
        dietary_fiber: mealFoodToEdit.dietary_fiber,
        sugars: mealFoodToEdit.sugars,
        vitamin_a: mealFoodToEdit.vitamin_a,
        vitamin_c: mealFoodToEdit.vitamin_c,
        calcium: mealFoodToEdit.calcium,
        iron: mealFoodToEdit.iron,
        caffeine_mg: mealFoodToEdit.caffeine_mg,
        water_ml: mealFoodToEdit.water_ml,
        alcohol_g: mealFoodToEdit.alcohol_g,
        added_sugars: mealFoodToEdit.added_sugars,
        glycemic_index: mealFoodToEdit.glycemic_index as GlycemicIndex,
        custom_nutrients: mealFoodToEdit.custom_nutrients,
      };
      const dummyFood: Food = {
        id: mealFoodToEdit.food_id || `temp-${index}`,
        name: mealFoodToEdit.food_name || '',
        is_custom: false,
        default_variant: defaultVariant,
        variants: [defaultVariant],
      };
      setSelectedFoodForUnitSelection(dummyFood);
      setEditingMealFood({ mealFood: mealFoodToEdit, index });
      setIsFoodUnitSelectorOpen(true);
    }
  };

  const handleFoodUnitSelected = (
    food: Food,
    quantity: number,
    unit: string,
    selectedVariant: FoodVariant
  ) => {
    const updatedMealFood: MealFood = {
      food_id: food.id,
      food_name: food.name,
      variant_id: selectedVariant.id,
      quantity: quantity,
      unit: unit,
      calories: selectedVariant.calories,
      protein: selectedVariant.protein,
      carbs: selectedVariant.carbs,
      fat: selectedVariant.fat,
      serving_size: selectedVariant.serving_size,
      serving_unit: selectedVariant.serving_unit,
      saturated_fat: selectedVariant.saturated_fat ?? undefined,
      polyunsaturated_fat: selectedVariant.polyunsaturated_fat,
      monounsaturated_fat: selectedVariant.monounsaturated_fat,
      trans_fat: selectedVariant.trans_fat,
      cholesterol: selectedVariant.cholesterol,
      sodium: selectedVariant.sodium ?? undefined,
      potassium: selectedVariant.potassium,
      dietary_fiber: selectedVariant.dietary_fiber,
      sugars: selectedVariant.sugars ?? undefined,
      vitamin_a: selectedVariant.vitamin_a,
      vitamin_c: selectedVariant.vitamin_c,
      calcium: selectedVariant.calcium,
      iron: selectedVariant.iron,
      caffeine_mg: selectedVariant.caffeine_mg,
      water_ml: selectedVariant.water_ml,
      alcohol_g: selectedVariant.alcohol_g,
      added_sugars: selectedVariant.added_sugars,
      glycemic_index: selectedVariant.glycemic_index,
      custom_nutrients: selectedVariant.custom_nutrients,
    };

    if (foodEntryId) {
      const logged = editingMealFood?.mealFood;
      updatedMealFood.food_entry_id = logged ? logged.food_entry_id : null;
      if (logged) {
        // The picker stands in a temporary food ID for a deleted food and
        // the food ID for a missing variant. Neither is a new library link.
        updatedMealFood.food_id = logged.food_id;
        if (
          !logged.food_id ||
          (!logged.variant_id && selectedVariant.id === food.id)
        ) {
          updatedMealFood.variant_id = undefined;
        }
      }
    }

    if (editingMealFood) {
      // Update existing meal food
      setMealFoods((prev) => {
        const newMealFoods = [...prev];
        newMealFoods[editingMealFood.index] = updatedMealFood;
        return newMealFoods;
      });
      toast({
        title: t('mealBuilder.successTitle', 'Success'),
        description: t('mealBuilder.foodUpdatedInMeal', {
          name: food.name,
          defaultValue: `${food.name} updated in meal.`,
        }),
      });
    } else {
      // Add new meal food
      setMealFoods((prev) => [...prev, updatedMealFood]);
      if (matchingIngredient) {
        const matched = matchingIngredient;
        setIngredientsToMatch((prev) => prev.filter((i) => i !== matched));
        setMatchingIngredient(null);
      }
      toast({
        title: t('mealBuilder.successTitle', 'Success'),
        description: t('mealBuilder.foodAddedToMeal', {
          foodName: food.name,
          defaultValue: `${food.name} added to meal.`,
        }),
      });
    }

    setIsFoodUnitSelectorOpen(false);
    setSelectedFoodForUnitSelection(null);
    setEditingMealFood(null); // Clear editing state
  };

  const handleRemoveFoodFromMeal = (index: number) => {
    setMealFoods((prev) => prev.filter((_, i) => i !== index));
    toast({
      title: t('mealBuilder.removedTitle', 'Removed'),
      description: t(
        'mealBuilder.foodRemovedFromMeal',
        'Food removed from meal.'
      ),
    });
  };

  const [isConsumedQuantityValid, setIsConsumedQuantityValid] = useState(true);

  const handleRetryTemplateYield = async () => {
    const templateId = templateInfo.id;
    if (!templateId || retryingTemplateYield) return;
    setRetryingTemplateYield(true);
    try {
      const loadedTemplate =
        (await queryClient.fetchQuery({
          ...mealViewOptions(templateId),
          staleTime: 0,
        })) ?? null;
      if (loadedTemplate) {
        const entrySnapshot = entrySnapshotRef.current;
        const entryUnit = entrySnapshot?.unit ?? servingUnit;
        const snapshotTotal = entrySnapshot?.total ?? null;
        const templateYield =
          loadedTemplate.serving_unit === 'serving'
            ? loadedTemplate.total_servings || 1
            : (loadedTemplate.serving_size || 1) *
              (loadedTemplate.total_servings || 1);
        setTemplateInfo((prev) => ({
          ...prev,
          id: templateId,
          size: loadedTemplate.serving_size || 1,
          unit: loadedTemplate.serving_unit || prev.unit,
          total_servings: loadedTemplate.total_servings || prev.total_servings,
        }));
        setDiaryYieldKnown(true);
        setDiaryTemplateYieldUnavailable(false);
        setTemplateYieldRetryError(false);
        if (snapshotTotal === null && !yieldEditedRef.current) {
          setTotalServings(templateYield.toString());
          if (entryUnit !== 'serving') {
            setTotalAmountText(templateYield.toString());
          }
        }
      } else {
        setTemplateYieldRetryError(true);
      }
    } catch (err) {
      warn(
        loggingLevel,
        'Failed to retry meal template fetch for logged meal:',
        err
      );
      setTemplateYieldRetryError(true);
    } finally {
      setRetryingTemplateYield(false);
    }
  };

  const handleSaveMeal = async () => {
    if (source === 'food-diary' && !isConsumedQuantityValid) return;
    if (
      source === 'food-diary' &&
      Boolean(foodEntryId) &&
      diaryTemplateYieldUnavailable
    ) {
      return;
    }
    // One normalization for every payload built below: an empty or
    // whitespace-only note is the absence of a note, not an empty string.
    const normalizedMealNotes = mealNotes.trim() || null;
    if (mealFoods.length === 0) {
      toast({
        title: t('mealBuilder.errorTitle', 'Error'),
        description: t(
          'mealBuilder.noFoodInMealError',
          'A meal must contain at least one food item.'
        ),
        variant: 'destructive',
      });
      return;
    }

    // Resolve any un-persisted foods (e.g. from photo estimation) before saving
    const resolvedFoods: MealFood[] = [];
    for (const mf of mealFoods) {
      if (
        mf.item_type === 'meal' ||
        mf.child_meal_id ||
        mf.food_id ||
        (source === 'food-diary' && foodEntryId)
      ) {
        // Logged ingredients already carry their nutrition snapshot. Editing
        // history must not recreate a library food whose link was deleted.
        resolvedFoods.push(mf);
        continue;
      }
      try {
        const cleanName = (mf.food_name || '').trim().toLowerCase();
        let matchedFood: Food | null = null;
        if (cleanName) {
          try {
            const searchResults = (await queryClient.fetchQuery(
              foodNameLookupOptions(mf.food_name || '', 5)
            )) as Food[];
            const found = (
              Array.isArray(searchResults) ? searchResults : []
            ).find((f: Food) => f.name.trim().toLowerCase() === cleanName);
            if (found) {
              matchedFood = found;
            }
          } catch {
            // ignore search error and proceed to create
          }
        }

        if (matchedFood?.id) {
          resolvedFoods.push({
            ...mf,
            food_id: matchedFood.id,
            variant_id:
              matchedFood.variants?.[0]?.id ||
              matchedFood.default_variant?.id ||
              undefined,
          });
          continue;
        }

        const created = await createFoodDatabaseItem({
          name: mf.food_name || 'Food item',
          calories: mf.calories ?? 0,
          protein: mf.protein ?? 0,
          carbs: mf.carbs ?? 0,
          fat: mf.fat ?? 0,
          serving_size: mf.serving_size || 100,
          serving_unit: mf.serving_unit || 'g',
          is_custom: true,
        });
        resolvedFoods.push({
          ...mf,
          food_id: created.id,
          variant_id: created.variants?.[0]?.id || undefined,
        });
      } catch (err) {
        // Pushing the unresolved row and carrying on would save a meal whose
        // ingredient has no food_id — silently unlinked, reported as success,
        // and impossible for the user to notice. Stop and say which one.
        error(loggingLevel, 'Failed to create food for meal ingredient:', err);
        toast({
          title: t('mealBuilder.errorTitle', 'Error'),
          description: t('mealBuilder.ingredientResolveFailed', {
            foodName: mf.food_name,
            defaultValue: `Could not save the ingredient "${mf.food_name}". Please try again.`,
          }),
          variant: 'destructive',
        });
        return;
      }
    }

    if (source === 'meal-management') {
      if (!mealName.trim()) {
        toast({
          title: t('mealBuilder.errorTitle', 'Error'),
          description: t(
            'mealBuilder.mealNameEmptyError',
            'Meal name cannot be empty.'
          ),
          variant: 'destructive',
        });
        return;
      }

      // Derive the persisted fields based on the unit:
      //   - serving === 'serving': user typed Total Servings directly;
      //     serving_size is tautologically 1 (server normalizes defensively).
      //   - other units: user typed Total Amount + Default Serving Size;
      //     derive total_servings = totalAmount / servingSize.
      // Validate explicitly — using `parseFloat(x) || 1` here would silently
      // coerce zero / empty / NaN to 1 and swallow the error before the server
      // could catch it.
      let persistedServingSize: number;
      let persistedTotalServings: number;
      if (servingUnit === 'serving') {
        const parsedTotalServings = parseFloat(totalServings);
        if (!Number.isFinite(parsedTotalServings) || parsedTotalServings <= 0) {
          toast({
            title: t('mealBuilder.errorTitle', 'Error'),
            description: t(
              'mealBuilder.invalidTotalServings',
              'Total servings must be greater than zero.'
            ),
            variant: 'destructive',
          });
          return;
        }
        persistedServingSize = 1;
        persistedTotalServings = parsedTotalServings;
      } else {
        const parsedServingSize = parseFloat(servingSize);
        const parsedTotalAmount = parseFloat(totalAmountText);
        if (!Number.isFinite(parsedServingSize) || parsedServingSize <= 0) {
          toast({
            title: t('mealBuilder.errorTitle', 'Error'),
            description: t(
              'mealBuilder.invalidDefaultServingSize',
              'Default serving size must be greater than zero.'
            ),
            variant: 'destructive',
          });
          return;
        }
        if (!Number.isFinite(parsedTotalAmount) || parsedTotalAmount <= 0) {
          toast({
            title: t('mealBuilder.errorTitle', 'Error'),
            description: t(
              'mealBuilder.invalidTotalAmount',
              'Total amount must be greater than zero.'
            ),
            variant: 'destructive',
          });
          return;
        }
        persistedServingSize = parsedServingSize;
        persistedTotalServings = Number(
          (parsedTotalAmount / parsedServingSize).toFixed(
            MEAL_SERVING_PRECISION
          )
        );
      }
      // Split the ordered picker list into the wire format: an order array
      // with __new__<n> placeholders, plus the files in matching index order.
      const { order: mealImageOrder, files: mealImageFiles } =
        splitPickerImages(mealImageItems);

      // An edit preserves omitted fields. A duplicate creates a new row, so
      // copy the original recipe even if the editor has since been hidden.
      const draftToSave = showRecipeBook
        ? recipeDraft
        : duplicateFromMealId
          ? initialRecipe
          : null;
      const recipe = draftToSave ? recipeDraftToFields(draftToSave) : null;
      if (recipe && !recipe.ok) {
        toast({
          title: t('mealBuilder.errorTitle', 'Error'),
          description: t(`recipes.errors.${recipe.error}`, {
            defaultValue: RECIPE_ERROR_DEFAULTS[recipe.error],
          }),
          variant: 'destructive',
        });
        return;
      }

      const mealData: MealPayload = {
        name: mealName,
        description: mealDescription,
        // Always send the key: an omitted `notes` means "leave unchanged"
        // server-side, so clearing a note has to send null.
        notes: normalizedMealNotes,
        is_public: isPublic,
        serving_size: persistedServingSize,
        serving_unit: servingUnit,
        total_servings: persistedTotalServings,
        images: mealImageOrder,
        ...recipe?.fields,
        foods: resolvedFoods.map((mf) => ({
          item_type: mf.item_type || 'food',
          food_id: mf.food_id,
          child_meal_id: mf.child_meal_id,
          food_name: mf.food_name,
          variant_id: mf.variant_id,
          quantity: mf.quantity,
          unit: mf.unit,
          calories: mf.calories,
          protein: mf.protein,
          carbs: mf.carbs,
          fat: mf.fat,
          serving_size: mf.serving_size,
          serving_unit: mf.serving_unit,
          saturated_fat: mf.saturated_fat,
          polyunsaturated_fat: mf.polyunsaturated_fat,
          monounsaturated_fat: mf.monounsaturated_fat,
          trans_fat: mf.trans_fat,
          cholesterol: mf.cholesterol,
          sodium: mf.sodium,
          potassium: mf.potassium,
          dietary_fiber: mf.dietary_fiber,
          sugars: mf.sugars,
          vitamin_a: mf.vitamin_a,
          vitamin_c: mf.vitamin_c,
          calcium: mf.calcium,
          iron: mf.iron,
          caffeine_mg: mf.caffeine_mg,
          water_ml: mf.water_ml,
          alcohol_g: mf.alcohol_g,
          added_sugars: mf.added_sugars,
          glycemic_index: mf.glycemic_index,
          custom_nutrients: mf.custom_nutrients,
        })),
      };

      try {
        if (mealId) {
          await updateMeal({
            mealId,
            mealPayload: mealData,
            imageFiles: mealImageFiles,
          });
        } else {
          await createMeal({
            mealPayload: mealData,
            imageFiles: mealImageFiles,
          });
        }
        await onSave?.();
      } catch (err) {
        error(loggingLevel, 'Error saving meal:', err);
      }
    } else if (source === 'food-diary') {
      if (!foodEntryDate || !foodEntryMealType || !activeUserId) {
        error(loggingLevel, 'Missing foodEntry context for food-diary save.');
        toast({
          title: t('mealBuilder.errorTitle', 'Error'),
          description: t(
            'mealBuilder.foodDiarySaveError',
            'Cannot save food diary entry: missing context.'
          ),
          variant: 'destructive',
        });
        return;
      }

      // When the builder describes a whole dish, the ingredient rows are the
      // dish and the serving model decides what fraction of it is logged. Every
      // part of that model has to be a positive number before anything is
      // scaled by it — `parseFloat(x) || 1` would quietly turn a typo into a
      // full-dish log.
      let dishServingSizeToSave = 1;
      let dishYieldToSave = 1;
      let consumedToSave = parseFloat(servingSize) || 1;
      if (source === 'food-diary') {
        if (servingUnit === 'serving') {
          const parsedYield = parseFloat(totalServings);
          if (!Number.isFinite(parsedYield) || parsedYield <= 0) {
            toast({
              title: t('mealBuilder.errorTitle', 'Error'),
              description: t(
                'mealBuilder.invalidTotalServings',
                'Total servings must be greater than zero.'
              ),
              variant: 'destructive',
            });
            return;
          }
          dishServingSizeToSave = 1;
          dishYieldToSave = parsedYield;
        } else {
          const parsedAmount = parseFloat(totalAmountText);
          if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
            toast({
              title: t('mealBuilder.errorTitle', 'Error'),
              description: t(
                'mealBuilder.invalidTotalAmount',
                'Total amount must be greater than zero.'
              ),
              variant: 'destructive',
            });
            return;
          }
          dishServingSizeToSave = 1;
          dishYieldToSave = parsedAmount;
        }
        const parsedConsumed = parseFloat(consumedQuantity);
        if (!Number.isFinite(parsedConsumed) || parsedConsumed <= 0) {
          toast({
            title: t('mealBuilder.errorTitle', 'Error'),
            description: t(
              'mealBuilder.invalidConsumedQuantity',
              'Quantity consumed must be greater than zero.'
            ),
            variant: 'destructive',
          });
          return;
        }
        consumedToSave = parsedConsumed;
      }

      let templateId = templateInfo.id;
      // If saving a new meal to diary, also save as reusable meal template if a name is provided
      if (!foodEntryId && !templateId && mealName.trim()) {
        try {
          const mealTemplateData: MealPayload = {
            name: mealName.trim(),
            description: mealDescription,
            notes: normalizedMealNotes,
            is_public: false,
            // The template holds the WHOLE dish, so re-logging one serving of
            // it later reproduces the portion being logged here.
            serving_size: dishServingSizeToSave,
            serving_unit: servingUnit || 'serving',
            total_servings: dishYieldToSave,
            images: [],
            foods: resolvedFoods.map((mf) => ({
              item_type: mf.item_type || 'food',
              food_id: mf.food_id,
              child_meal_id: mf.child_meal_id,
              food_name: mf.food_name,
              variant_id: mf.variant_id,
              quantity: mf.quantity,
              unit: mf.unit,
              calories: mf.calories,
              protein: mf.protein,
              carbs: mf.carbs,
              fat: mf.fat,
              serving_size: mf.serving_size,
              serving_unit: mf.serving_unit,
              saturated_fat: mf.saturated_fat,
              polyunsaturated_fat: mf.polyunsaturated_fat,
              monounsaturated_fat: mf.monounsaturated_fat,
              trans_fat: mf.trans_fat,
              cholesterol: mf.cholesterol,
              sodium: mf.sodium,
              potassium: mf.potassium,
              dietary_fiber: mf.dietary_fiber,
              sugars: mf.sugars,
              vitamin_a: mf.vitamin_a,
              vitamin_c: mf.vitamin_c,
              calcium: mf.calcium,
              iron: mf.iron,
              caffeine_mg: mf.caffeine_mg,
              water_ml: mf.water_ml,
              alcohol_g: mf.alcohol_g,
              added_sugars: mf.added_sugars,
              glycemic_index: mf.glycemic_index,
              custom_nutrients: mf.custom_nutrients,
            })),
          };
          const createdMeal = await createMeal({
            mealPayload: mealTemplateData,
            imageFiles: [],
          });
          if (createdMeal?.id) {
            templateId = createdMeal.id;
          }
        } catch (err) {
          warn(loggingLevel, 'Could not save reusable meal template:', err);
        }
      }

      const entryFoods = resolvedFoods;

      const foodEntryMealData = {
        meal_template_id: templateId,
        meal_type: foodEntryMealType,
        entry_date: foodEntryDate,
        name: mealName.trim() || 'Custom Meal',
        description: mealDescription,
        notes: normalizedMealNotes,
        quantity: consumedToSave,
        unit: servingUnit,
        entry_total_servings: dishYieldToSave,
        foods: entryFoods,
        entry_time: entryTime || null,
      };

      try {
        let loggedMealId: string | undefined;
        if (foodEntryId) {
          // Use foodEntryId for an update
          await updateFoodEntryMeal({
            id: foodEntryId,
            data: foodEntryMealData,
          });
        } else {
          const logged = await createFoodEntryMeal(foodEntryMealData);
          loggedMealId = logged?.id;
        }
        await onSave?.(loggedMealId);
      } catch (err) {
        error(loggingLevel, 'Error updating food diary meal entry:', err);
      }
    }
  };

  /** A positive number from a text input, else the given fallback. */
  const positiveOr = (value: string, fallback: number) => {
    const parsed = parseFloat(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  };

  // The dish's serving model, as the inputs currently describe it. For the
  // 'serving' unit the user types the yield directly and a serving is
  // tautologically 1; otherwise the yield is the batch divided by one serving.
  const dishServingSize =
    source === 'food-diary' || servingUnit === 'serving'
      ? 1
      : positiveOr(servingSize, 1);
  const dishYield =
    servingUnit === 'serving'
      ? positiveOr(totalServings, 1)
      : source === 'food-diary'
        ? positiveOr(totalAmountText, 1)
        : positiveOr(totalAmountText, 1) / dishServingSize;

  const calculateMealNutrition = useCallback(() => {
    // Initialize totals for all visible nutrients
    const totals: Record<string, number> = {};
    visibleNutrients.forEach((n) => (totals[n] = 0));

    mealFoods.forEach((mf) => {
      // Use the nutritional information stored directly in the MealFood object
      const scale = mf.quantity / (mf.serving_size || 1);

      visibleNutrients.forEach((nutrient) => {
        let val = 0;
        // Check standard properties first
        if (
          nutrient in mf &&
          typeof mf[nutrient as keyof typeof mf] === 'number'
        ) {
          val = mf[nutrient as keyof typeof mf] as number;
        } else if (mf.custom_nutrients && nutrient in mf.custom_nutrients) {
          // Check custom nutrients
          const customVal = mf.custom_nutrients[nutrient];
          val =
            typeof customVal === 'number' ? customVal : Number(customVal) || 0;
        }

        totals[nutrient] = (totals[nutrient] || 0) + val * scale;
      });
    });

    return totals;
  }, [mealFoods, visibleNutrients]);

  const mealTotals = calculateMealNutrition();
  // Energy and macros for the bars, whatever nutrients the person shows.
  const coreTotals = mealFoods.reduce(
    (totals, mf) => {
      const scale = mf.quantity / (mf.serving_size || 1);
      totals.calories += (Number(mf.calories) || 0) * scale;
      totals.protein += (Number(mf.protein) || 0) * scale;
      totals.carbs += (Number(mf.carbs) || 0) * scale;
      totals.fat += (Number(mf.fat) || 0) * scale;
      return totals;
    },
    { calories: 0, protein: 0, carbs: 0, fat: 0 }
  );

  const usesLegacyServingMath =
    templateInfo.legacy_serving_unit_math && templateInfo.has_server_scaling;

  let displayScale = 1;
  if (nutritionView === 'logged') {
    const qty = positiveOr(consumedQuantity, 1);
    if (usesLegacyServingMath && servingUnit === 'serving') {
      displayScale = qty;
    } else {
      const denominator = dishServingSize * dishYield;
      displayScale = denominator > 0 ? qty / denominator : 1;
    }
  } else if (nutritionView === 'perServing') {
    displayScale = dishYield > 0 ? 1 / dishYield : 1;
  } else if (nutritionView === 'total') {
    displayScale = 1;
  }

  const ingredientsWeightGrams = useMemo(
    () => calculateMealIngredientsWeightGrams(mealFoods),
    [mealFoods]
  );
  const preferredWeightUnit = preferredMealWeightUnit(foodServingUnit);
  const isTemplateOrLoggedMeal = Boolean(
    foodEntryId || mealId || templateInfo.id
  );
  const templateTotalAmount =
    templateInfo.unit === 'serving'
      ? templateInfo.total_servings || 1
      : (templateInfo.size || 1) * (templateInfo.total_servings || 1);

  const diaryUnitOptions = useMemo(() => {
    if (!isTemplateOrLoggedMeal) return [...MEAL_SERVING_UNITS];
    const opts = mealLoggingUnitOptions(templateInfo.unit, foodServingUnit);
    if (servingUnit && !opts.includes(servingUnit)) {
      opts.push(servingUnit);
    }
    return opts;
  }, [isTemplateOrLoggedMeal, templateInfo.unit, foodServingUnit, servingUnit]);

  const activeWeightBatch = useMemo(() => {
    if (!isMealWeightUnit(servingUnit)) return null;
    return resolveMealBatchWeight({
      targetUnit: servingUnit,
      templateUnit: templateInfo.unit,
      templateTotalAmount,
      ingredientsWeightGrams,
    });
  }, [
    servingUnit,
    templateInfo.unit,
    templateTotalAmount,
    ingredientsWeightGrams,
  ]);

  // Live ingredient edits update the auto-summed batch weight unless the user
  // entered a custom dish weight.
  useOnChange([ingredientsWeightGrams], () => {
    if (
      source !== 'food-diary' ||
      !isMealWeightUnit(servingUnit) ||
      batchWeightSource !== 'ingredients'
    ) {
      return;
    }
    if (ingredientsWeightGrams > 0) {
      const nextWeight = convertMealWeight(
        ingredientsWeightGrams,
        'g',
        servingUnit
      );
      setTotalAmountText(formatMealWeightInput(nextWeight));
    } else {
      setTotalAmountText('');
    }
  });

  const handleDiaryUnitChange = (value: string) => {
    const previousUnit = servingUnit;
    if (value === previousUnit) return;
    if (source === 'food-diary' && Boolean(foodEntryId) && !diaryYieldKnown) {
      return;
    }
    const parsedFromWeight = parseFloat(totalAmountText);
    if (
      isTemplateOrLoggedMeal &&
      isMealWeightUnit(previousUnit) &&
      !isMealWeightUnit(value) &&
      (!Number.isFinite(parsedFromWeight) || parsedFromWeight <= 0)
    ) {
      return;
    }
    yieldEditedRef.current = true;
    if (!isTemplateOrLoggedMeal) {
      setServingUnit(value);
      if (value === 'serving') {
        if (previousUnit !== 'serving') {
          const parsedAmount = parseFloat(totalAmountText);
          if (parsedAmount > 0 && Number.isFinite(parsedAmount)) {
            setTotalServings(String(parsedAmount));
          }
        }
        setServingSize('1');
      } else if (previousUnit === 'serving') {
        setServingSize('1');
        setTotalAmountText(totalServings || '1');
      }
      return;
    }

    const rawFromTotal = isMealWeightUnit(previousUnit)
      ? Number.isFinite(parsedFromWeight) && parsedFromWeight > 0
        ? parsedFromWeight
        : 0
      : previousUnit === 'serving'
        ? positiveOr(totalServings, 1)
        : positiveOr(totalAmountText, 1);
    const fromTotalAmount =
      usesLegacyServingMath && previousUnit === 'serving' ? 1 : rawFromTotal;
    const currentQty = positiveOr(consumedQuantity, 1);

    if (isMealWeightUnit(value)) {
      let nextBatchWeight: number | null;
      let nextSource: 'template' | 'ingredients' | 'custom' | 'entry';

      const parsedCurrentBatch = parseFloat(totalAmountText);
      if (
        isMealWeightUnit(previousUnit) &&
        Number.isFinite(parsedCurrentBatch) &&
        parsedCurrentBatch > 0
      ) {
        nextBatchWeight = convertMealWeight(
          parsedCurrentBatch,
          previousUnit,
          value
        );
        nextSource =
          batchWeightSource === 'entry' ? 'custom' : batchWeightSource;
      } else if (retainedBatchWeightRef.current !== null) {
        const retained = retainedBatchWeightRef.current;
        if (retained.source === 'ingredients') {
          nextBatchWeight =
            ingredientsWeightGrams > 0
              ? convertMealWeight(ingredientsWeightGrams, 'g', value)
              : null;
          nextSource = 'ingredients';
        } else {
          nextBatchWeight = convertMealWeight(retained.grams, 'g', value);
          nextSource = retained.source;
        }
      } else {
        const resolved = resolveMealBatchWeight({
          targetUnit: value,
          templateUnit: templateInfo.unit,
          templateTotalAmount,
          ingredientsWeightGrams,
        });
        nextBatchWeight = resolved.weight;
        nextSource = resolved.source === 'none' ? 'custom' : resolved.source;
      }

      setServingSize('1');
      setTotalAmountText(
        nextBatchWeight !== null ? formatMealWeightInput(nextBatchWeight) : ''
      );
      setBatchWeightSource(nextSource);
      // Saving after switching into a weight unit persists a positive
      // entry_total_servings snapshot, so subsequent conversions/previews
      // must follow the server's snapshotted legacy scaling model.
      if (!templateInfo.has_server_scaling) {
        setTemplateInfo((prev) => ({ ...prev, has_server_scaling: true }));
      }

      const convertedQty = convertMealPortionOnUnitSwitch({
        currentQuantity: currentQty,
        fromUnit: previousUnit,
        toUnit: value,
        fromTotalAmount,
        toTotalAmount: nextBatchWeight,
      });
      setConsumedQuantity(
        convertedQty !== null ? formatMealWeightInput(convertedQty) : ''
      );
    } else {
      const parsedCurrentBatch = parseFloat(totalAmountText);
      if (
        isMealWeightUnit(previousUnit) &&
        Number.isFinite(parsedCurrentBatch) &&
        parsedCurrentBatch > 0
      ) {
        retainedBatchWeightRef.current = {
          grams: convertMealWeight(parsedCurrentBatch, previousUnit, 'g'),
          source: batchWeightSource,
        };
      }

      const targetTotal =
        retainedNonWeightYieldRef.current &&
        retainedNonWeightYieldRef.current.unit === value &&
        retainedNonWeightYieldRef.current.total > 0
          ? retainedNonWeightYieldRef.current.total
          : entrySnapshotRef.current &&
              entrySnapshotRef.current.unit === value &&
              entrySnapshotRef.current.total !== null &&
              entrySnapshotRef.current.total > 0
            ? entrySnapshotRef.current.total
            : templateTotalAmount > 0
              ? templateTotalAmount
              : 1;
      // handleSaveMeal persists a positive entry_total_servings snapshot, so
      // returning to servings on a legacy entry activates denominator-1 math.
      const outgoingUsesLegacyServingMath =
        templateInfo.legacy_serving_unit_math && value === 'serving';
      if (outgoingUsesLegacyServingMath && !templateInfo.has_server_scaling) {
        setTemplateInfo((prev) => ({ ...prev, has_server_scaling: true }));
      }
      const conversionToTotal = outgoingUsesLegacyServingMath ? 1 : targetTotal;
      setServingSize('1');
      if (value === 'serving') {
        setTotalServings(formatMealWeightInput(targetTotal));
      } else {
        setTotalAmountText(formatMealWeightInput(targetTotal));
      }
      setBatchWeightSource('template');

      const convertedQty = convertMealPortionOnUnitSwitch({
        currentQuantity: currentQty,
        fromUnit: previousUnit,
        toUnit: value,
        fromTotalAmount,
        toTotalAmount: conversionToTotal,
      });
      if (convertedQty !== null) {
        setConsumedQuantity(formatMealWeightInput(convertedQty));
      }
    }

    setServingUnit(value);
  };

  const estimatedTotalWeightInPreferredUnit =
    ingredientsWeightGrams > 0
      ? roundMealWeightForDisplay(
          convertMealWeight(ingredientsWeightGrams, 'g', preferredWeightUnit),
          preferredWeightUnit
        )
      : null;
  const estimatedPerServingWeight =
    estimatedTotalWeightInPreferredUnit !== null && dishYield > 1
      ? roundMealWeightForDisplay(
          estimatedTotalWeightInPreferredUnit / dishYield,
          preferredWeightUnit
        )
      : null;

  const servingModelFields = (
    // Meal-management serving model:
    //   serving === 'serving' →
    //     [ Total Servings ] [ Unit ]
    //   other units →
    //     [ Total Amount ]   [ Unit ]
    //     [ Default Serving Size ]
    //   Total Amount + Default Serving Size live alongside Unit, with the
    //   unit suffix shown inside each input as light text. total_servings
    //   is derived on save: totalAmount / defaultServingSize.
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          {servingUnit === 'serving' ? (
            <>
              <Label htmlFor="totalServings">
                {t('mealBuilder.totalServings', 'Total Servings')}
              </Label>
              <Input
                id="totalServings"
                type="number"
                step="any"
                min="0"
                value={totalServings}
                onChange={(e) => setTotalServings(e.target.value)}
                placeholder="1"
              />
            </>
          ) : (
            <>
              <Label htmlFor="totalAmount">
                {t(
                  'mealBuilder.totalAmount2',
                  'Total Amount ({{servingUnit}})',
                  { servingUnit }
                )}
              </Label>
              <Input
                id="totalAmount"
                type="number"
                step="any"
                min="0"
                value={totalAmountText}
                onChange={(e) => setTotalAmountText(e.target.value)}
                placeholder="1"
              />
            </>
          )}
        </div>
        <div className="space-y-2">
          <Label htmlFor="servingUnit">
            {t('mealBuilder.servingUnit', 'Unit')}
          </Label>
          <Select
            value={servingUnit}
            onValueChange={(value) => {
              const previousUnit = servingUnit;
              setServingUnit(value);
              if (value === 'serving') {
                // Switching INTO serving-unit.
                // If coming from a quantity-based unit, derive
                // total_servings from the current Total Amount /
                // Default Serving Size so the user's recipe definition
                // isn't silently lost when serving_size collapses to 1.
                if (previousUnit !== 'serving') {
                  const parsedAmount = parseFloat(totalAmountText);
                  const parsedSize = parseFloat(servingSize);
                  if (
                    parsedAmount > 0 &&
                    parsedSize > 0 &&
                    Number.isFinite(parsedAmount) &&
                    Number.isFinite(parsedSize)
                  ) {
                    setTotalServings(String(parsedAmount / parsedSize));
                  }
                }
                setServingSize('1');
              } else if (previousUnit === 'serving') {
                // Switching OUT of serving-unit: serving_size now means
                // per-serving quantity, default it to 1. Initialize
                // Total Amount from current total_servings × 1 = totalServings.
                setServingSize('1');
                setTotalAmountText(totalServings || '1');
              }
            }}
          >
            <SelectTrigger>
              <SelectValue placeholder={t('mealBuilder.unit', 'Unit')} />
            </SelectTrigger>
            <SelectContent>
              {MEAL_SERVING_UNITS.map((unit) => (
                <SelectItem key={unit} value={unit}>
                  {t(`mealBuilder.servingUnits.${unit}`, {
                    defaultValue: MEAL_SERVING_UNIT_LABELS[unit],
                  })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      {servingUnit !== 'serving' && (
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor="servingSize">
              {t(
                'mealBuilder.defaultServingSize2',
                'Default Serving Size ({{servingUnit}})',
                { servingUnit }
              )}
            </Label>
            <Input
              id="servingSize"
              type="number"
              step="any"
              value={servingSize}
              onChange={(e) => setServingSize(e.target.value)}
              placeholder="1"
            />
          </div>
          <div />
        </div>
      )}
      {estimatedTotalWeightInPreferredUnit !== null && (
        <p className="text-xs text-muted-foreground">
          {estimatedPerServingWeight !== null
            ? t('mealBuilder.estimatedWeightPerServing', {
                total: estimatedTotalWeightInPreferredUnit,
                perServing: estimatedPerServingWeight,
                unit: preferredWeightUnit,
                defaultValue:
                  'Estimated weight: ~{{total}} {{unit}} total · ~{{perServing}} {{unit}} / serving',
              })
            : t('mealBuilder.estimatedWeightTotal', {
                total: estimatedTotalWeightInPreferredUnit,
                unit: preferredWeightUnit,
                defaultValue: 'Estimated weight: ~{{total}} {{unit}} total',
              })}
        </p>
      )}
    </div>
  );

  // A preference refresh must not close the dialog: its discard confirmation
  // and this component's matched foods and other edits still belong to the user.
  if (
    !showRecipeBook &&
    (importedRecipe ||
      pendingRecipeTag.trim() !== '' ||
      JSON.stringify(recipeDraft) !== JSON.stringify(initialRecipe))
  ) {
    return (
      <PausedRecipeNotice
        onDiscardChanges={
          importedRecipe
            ? undefined
            : () => {
                setRecipeDraft(initialRecipe);
                setPendingRecipeTag('');
              }
        }
      />
    );
  }

  if (!ingredientsLoaded) {
    return (
      <div className="space-y-3 pt-4">
        {mealLoadFailed ? (
          <p role="alert" className="text-destructive">
            {t('mealBuilder.loadMealError', 'Failed to load meal for editing.')}
          </p>
        ) : (
          <p role="status">
            {t('mealBuilder.loadingIngredients', 'Loading meal ingredients…')}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onCancel}>
            {t('common.cancel', 'Cancel')}
          </Button>
          {mealLoadFailed && (
            <Button
              onClick={() => {
                loadedIdRef.current = null;
                setMealLoadFailed(false);
                setMealLoadRetry((attempt) => attempt + 1);
              }}
            >
              {t('mealBuilder.retryLoad', 'Retry loading meal')}
            </Button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 pt-4">
      <div className="space-y-2">
        <Label htmlFor="mealName">
          {t('mealBuilder.mealName', 'Meal Name')}
        </Label>
        <Input
          id="mealName"
          value={mealName}
          onChange={(e) => setMealName(e.target.value)}
          placeholder={t(
            'mealBuilder.mealNamePlaceholder',
            'e.g., High Protein Breakfast'
          )}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="mealDescription">
          {t('mealBuilder.mealDescription', 'Description (Optional)')}
        </Label>
        <Textarea
          id="mealDescription"
          value={mealDescription}
          onChange={(e) => setMealDescription(e.target.value)}
          placeholder={t(
            'mealBuilder.mealDescriptionPlaceholder',
            'e.g., My go-to morning meal'
          )}
        />
      </div>
      {source !== 'food-diary' && (
        <FoodImagePicker
          idPrefix="meal"
          items={mealImageItems}
          onItemsChange={setMealImageItems}
          labelText={t('mealBuilder.mealImages', 'Images')}
        />
      )}
      <div className="flex items-center space-x-2">
        <Checkbox
          id="isPublic"
          checked={isPublic}
          onCheckedChange={(checked: boolean) => setIsPublic(checked)}
          disabled={source === 'food-diary'} // Disable public sharing for food diary entries
        />
        <Label htmlFor="isPublic">
          {t('mealBuilder.shareWithPublic', 'Share with Public')}
        </Label>
      </div>
      {isPublic && (
        <p className="text-sm text-muted-foreground mt-2">
          {t(
            'mealBuilder.shareWithPublicNote',
            'Note: All foods in this meal will be marked as public.'
          )}
        </p>
      )}

      <div className="space-y-4">
        <h3 className="text-lg font-semibold">
          {source === 'food-diary'
            ? t(
                'mealBuilder.foodsInMealWholeDish',
                'Recipe Ingredients (Whole Dish)'
              )
            : t('mealBuilder.foodsInMeal', 'Foods in Meal')}
        </h3>
        {source === 'food-diary' && (
          <p className="text-xs text-muted-foreground -mt-2">
            {t(
              'mealBuilder.foodsInMealWholeDishHint',
              'Enter ingredient amounts for the entire recipe; your portion is calculated above.'
            )}
          </p>
        )}
        {mealFoods.length === 0 ? (
          <p className="text-muted-foreground">
            {t('mealBuilder.noFoodsInMeal', 'No foods added to this meal yet.')}
          </p>
        ) : (
          <div className="space-y-2">
            {mealFoods.map((mf, index) => {
              const scale = mf.quantity / (mf.serving_size || 1);

              return (
                <div
                  key={index}
                  className="flex flex-col p-3 border rounded-md space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      {mf.item_type === 'meal' ? (
                        <button
                          type="button"
                          className="font-medium underline decoration-dotted underline-offset-2 text-left"
                          onClick={() =>
                            mf.child_meal_id &&
                            setViewingLinkedMealId(mf.child_meal_id)
                          }
                        >
                          {mf.child_meal_name || mf.food_name}
                        </button>
                      ) : (
                        <span className="font-medium">{mf.food_name}</span>
                      )}
                      {mf.item_type === 'meal' && (
                        <Badge
                          variant="secondary"
                          className="flex items-center gap-1"
                        >
                          <Link2 className="h-3 w-3" />
                          {t('mealBuilder.linkedMealBadge', 'Linked meal')}
                        </Badge>
                      )}
                    </div>
                    <div className="flex items-center space-x-1">
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={t('common.edit', 'Edit')}
                        onClick={() => handleEditFoodInMeal(index)}
                      >
                        <Edit className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => handleRemoveFoodFromMeal(index)}
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                  <div className="flex flex-col sm:flex-row justify-between text-sm text-muted-foreground">
                    <div>{formatQuantityUnit(t, mf.quantity, mf.unit)}</div>
                    <div className="flex space-x-3 mt-1 sm:mt-0">
                      <div className="flex space-x-3 mt-1 sm:mt-0 flex-wrap gap-y-1">
                        {visibleNutrients.map((key) => {
                          const meta = getNutrientMetadata(key);
                          let val = 0;
                          // Calculate value for this specific food item
                          if (
                            key in mf &&
                            typeof mf[key as keyof typeof mf] === 'number'
                          ) {
                            val = mf[key as keyof typeof mf] as number;
                          } else if (
                            mf.custom_nutrients &&
                            key in mf.custom_nutrients
                          ) {
                            const customVal = mf.custom_nutrients[key];
                            val =
                              typeof customVal === 'number'
                                ? customVal
                                : Number(customVal) || 0;
                          }

                          const effectiveVal =
                            key === 'carbs' && showNetCarbs
                              ? toDisplayCarbs(
                                  val * scale,
                                  (Number(mf.dietary_fiber) || 0) * scale,
                                  'excluding_fiber'
                                )
                              : val * scale;

                          const displayVal =
                            key === 'calories'
                              ? Math.round(
                                  convertEnergy(val * scale, 'kcal', energyUnit)
                                )
                              : formatNutrientValue(key, effectiveVal, []);

                          const unit =
                            key === 'calories'
                              ? getEnergyUnitString(energyUnit)
                              : meta.unit;
                          const label =
                            key === 'carbs' && showNetCarbs
                              ? t('nutrition.netCarbs', 'Net Carbs')
                              : t(meta.label, meta.defaultLabel);

                          return (
                            <span key={key} className={`${meta.color} mr-2`}>
                              {key === 'calories' ? '' : `${label.charAt(0)}: `}
                              {displayVal}
                              {unit}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {source === 'food-diary' ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                {servingUnit === 'serving' ? (
                  <>
                    <Label htmlFor="totalServings">
                      {t('mealBuilder.totalServings', 'Total Servings')}
                    </Label>
                    <Input
                      id="totalServings"
                      type="number"
                      step="any"
                      min="0"
                      value={totalServings}
                      onChange={(e) => {
                        yieldEditedRef.current = true;
                        const nextText = e.target.value;
                        setTotalServings(nextText);
                        const parsed = parseFloat(nextText);
                        if (Number.isFinite(parsed) && parsed > 0) {
                          retainedNonWeightYieldRef.current = {
                            unit: 'serving',
                            total: parsed,
                          };
                        } else if (
                          retainedNonWeightYieldRef.current?.unit === 'serving'
                        ) {
                          retainedNonWeightYieldRef.current = null;
                        }
                      }}
                      placeholder="1"
                    />
                  </>
                ) : (
                  <>
                    <Label htmlFor="totalAmount">
                      {t(
                        'mealBuilder.totalDishAmount2',
                        'Total Dish Amount ({{servingUnit}})',
                        { servingUnit }
                      )}
                    </Label>
                    <Input
                      id="totalAmount"
                      type="number"
                      step="any"
                      min="0"
                      value={totalAmountText}
                      onChange={(e) => {
                        yieldEditedRef.current = true;
                        const nextText = e.target.value;
                        setTotalAmountText(nextText);
                        setBatchWeightSource('custom');
                        if (isMealWeightUnit(servingUnit)) {
                          const parsed = parseFloat(nextText);
                          retainedBatchWeightRef.current =
                            Number.isFinite(parsed) && parsed > 0
                              ? {
                                  grams: convertMealWeight(
                                    parsed,
                                    servingUnit,
                                    'g'
                                  ),
                                  source: 'custom',
                                }
                              : null;
                        } else {
                          const parsed = parseFloat(nextText);
                          if (Number.isFinite(parsed) && parsed > 0) {
                            retainedNonWeightYieldRef.current = {
                              unit: servingUnit,
                              total: parsed,
                            };
                          } else if (
                            retainedNonWeightYieldRef.current?.unit ===
                            servingUnit
                          ) {
                            retainedNonWeightYieldRef.current = null;
                          }
                        }
                      }}
                      placeholder="1"
                    />
                  </>
                )}
              </div>
              <div className="space-y-2">
                <Label htmlFor="servingUnit">
                  {t('mealBuilder.servingUnit', 'Unit')}
                </Label>
                <Select
                  value={servingUnit}
                  onValueChange={handleDiaryUnitChange}
                  disabled={
                    source === 'food-diary' &&
                    Boolean(foodEntryId) &&
                    !diaryYieldKnown
                  }
                >
                  <SelectTrigger>
                    <SelectValue placeholder={t('mealBuilder.unit', 'Unit')} />
                  </SelectTrigger>
                  <SelectContent>
                    {diaryUnitOptions.map((unit) => (
                      <SelectItem key={unit} value={unit}>
                        {t(`mealBuilder.servingUnits.${unit}`, {
                          defaultValue:
                            MEAL_SERVING_UNIT_LABELS[unit as MealServingUnit] ??
                            unit,
                        })}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            {isTemplateOrLoggedMeal &&
              isMealWeightUnit(servingUnit) &&
              activeWeightBatch &&
              ((activeWeightBatch.templateWeightInUnit !== null &&
                !isSameMealWeightInput(
                  parseFloat(totalAmountText),
                  activeWeightBatch.templateWeightInUnit
                )) ||
                (activeWeightBatch.ingredientsWeightInUnit !== null &&
                  !isSameMealWeightInput(
                    parseFloat(totalAmountText),
                    activeWeightBatch.ingredientsWeightInUnit
                  ))) && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  {activeWeightBatch.templateWeightInUnit !== null &&
                    !isSameMealWeightInput(
                      parseFloat(totalAmountText),
                      activeWeightBatch.templateWeightInUnit
                    ) && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 px-2 text-xs"
                        onClick={() => {
                          yieldEditedRef.current = true;
                          retainedBatchWeightRef.current = {
                            grams: convertMealWeight(
                              activeWeightBatch.templateWeightInUnit!,
                              servingUnit,
                              'g'
                            ),
                            source: 'template',
                          };
                          setTotalAmountText(
                            formatMealWeightInput(
                              activeWeightBatch.templateWeightInUnit!
                            )
                          );
                          setBatchWeightSource('template');
                        }}
                      >
                        {t('mealBuilder.useRecipeWeight', {
                          weight: roundMealWeightForDisplay(
                            activeWeightBatch.templateWeightInUnit,
                            servingUnit
                          ),
                          unit: servingUnit,
                          defaultValue:
                            'Use recipe weight ({{weight}} {{unit}})',
                        })}
                      </Button>
                    )}
                  {activeWeightBatch.ingredientsWeightInUnit !== null &&
                    !isSameMealWeightInput(
                      parseFloat(totalAmountText),
                      activeWeightBatch.ingredientsWeightInUnit
                    ) && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 px-2 text-xs"
                        onClick={() => {
                          yieldEditedRef.current = true;
                          retainedBatchWeightRef.current = {
                            grams: convertMealWeight(
                              activeWeightBatch.ingredientsWeightInUnit!,
                              servingUnit,
                              'g'
                            ),
                            source: 'ingredients',
                          };
                          setTotalAmountText(
                            formatMealWeightInput(
                              activeWeightBatch.ingredientsWeightInUnit!
                            )
                          );
                          setBatchWeightSource('ingredients');
                        }}
                      >
                        {t('mealBuilder.useIngredientSum', {
                          weight: roundMealWeightForDisplay(
                            activeWeightBatch.ingredientsWeightInUnit,
                            servingUnit
                          ),
                          unit: servingUnit,
                          defaultValue:
                            'Use ingredient sum ({{weight}} {{unit}})',
                        })}
                      </Button>
                    )}
                </div>
              )}

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="consumedQuantity">
                  {t(
                    'mealBuilder.quantityConsumed',
                    'Quantity Consumed ({{servingUnit}})',
                    { servingUnit }
                  )}
                </Label>
                <NumericInput
                  id="consumedQuantity"
                  allowExpressions
                  onValidityChange={setIsConsumedQuantityValid}
                  decimals={3}
                  required
                  step="any"
                  min="0"
                  value={
                    consumedQuantity === ''
                      ? undefined
                      : Number(consumedQuantity)
                  }
                  onValueChange={(value) => {
                    setConsumedQuantity(value?.toString() ?? '');
                  }}
                  placeholder="1"
                />
                <p className="text-xs text-muted-foreground">
                  {t(
                    'mealBuilder.diaryConsumedQuantityHint',
                    'How much of the dish goes in your diary'
                  )}
                </p>
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label id="entryTime-label">
                    {t('mealBuilder.entryTimeOptional', {
                      defaultValue: 'Time (optional)',
                    })}
                  </Label>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setEntryTime('')}
                      disabled={!entryTime}
                      className="inline-flex items-center gap-1 rounded-md border border-input bg-background px-3 py-1 text-sm font-medium text-muted-foreground shadow-sm hover:bg-destructive/10 hover:text-destructive transition-colors disabled:opacity-40 disabled:pointer-events-none"
                      title={t('mealBuilder.clearTime', {
                        defaultValue: 'Clear time',
                      })}
                    >
                      <X className="h-4 w-4" />
                      {t('mealBuilder.clear', { defaultValue: 'Clear' })}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const { hour, minute } = userHourMinute(timezone);
                        setEntryTime(
                          `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
                        );
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-input bg-background px-3 py-1 text-sm font-medium text-foreground shadow-sm hover:bg-accent hover:text-accent-foreground transition-colors"
                      title={t('mealBuilder.setToCurrentTime', {
                        defaultValue: 'Set to current local time',
                      })}
                    >
                      <Clock className="h-4 w-4" />
                      {t('mealBuilder.now', { defaultValue: 'Now' })}
                    </button>
                  </div>
                </div>
                <TimeInput
                  id="entryTime"
                  aria-labelledby="entryTime-label"
                  value={entryTime}
                  onChange={setEntryTime}
                />
              </div>
            </div>

            {dishYield > 0 && (
              <p className="text-xs text-muted-foreground">
                {t(
                  'mealBuilder.diaryPortionExplainer',
                  'This dish yields {{total}} {{unit}} in total and you logged {{consumed}} {{unit}} ({{pct}}%), so each ingredient below counts at {{pct}}% on your plate.',
                  {
                    total:
                      servingUnit === 'serving'
                        ? totalServings
                        : totalAmountText,
                    unit: servingUnit,
                    consumed: consumedQuantity,
                    pct:
                      Math.round(
                        (positiveOr(consumedQuantity, 1) / dishYield) * 10000
                      ) / 100,
                  }
                )}
              </p>
            )}
          </div>
        ) : (
          servingModelFields
        )}
        <div className="space-y-2">
          {/* Diary mode weighs the portion against the whole dish, so it
              toggles Consumed vs Total. Meal management has no consumed
              portion and toggles Per serving vs Total instead. */}
          <Tabs
            value={nutritionView}
            onValueChange={(value) =>
              setNutritionView(value as 'logged' | 'perServing' | 'total')
            }
          >
            <TabsList>
              {source === 'food-diary' ? (
                <TabsTrigger value="logged">
                  {t('mealBuilder.consumedTab', 'Consumed')}
                </TabsTrigger>
              ) : (
                <TabsTrigger value="perServing">
                  {t('mealBuilder.perServingTab', 'Per serving')}
                </TabsTrigger>
              )}
              <TabsTrigger value="total">
                {t('mealBuilder.totalTab', 'Total')}
              </TabsTrigger>
            </TabsList>
          </Tabs>
          {mealFoods.length > 0 ? (
            <MealMacroBars
              calories={coreTotals.calories * displayScale}
              protein={coreTotals.protein * displayScale}
              carbs={coreTotals.carbs * displayScale}
              fat={coreTotals.fat * displayScale}
            />
          ) : null}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-sm text-muted-foreground">
            {visibleNutrients.map((key) => {
              const meta = getNutrientMetadata(key);
              const rawVal = mealTotals[key] || 0;
              const scaledVal = rawVal * displayScale;
              const val =
                key === 'carbs' && showNetCarbs
                  ? toDisplayCarbs(
                      scaledVal,
                      (mealTotals['dietary_fiber'] || 0) * displayScale,
                      'excluding_fiber'
                    )
                  : scaledVal;
              const displayVal =
                key === 'calories'
                  ? formatNutrientValue(
                      key,
                      convertEnergy(val, 'kcal', energyUnit),
                      []
                    )
                  : formatNutrientValue(key, val, []);
              const unit =
                key === 'calories'
                  ? getEnergyUnitString(energyUnit)
                  : meta.unit;
              const label =
                key === 'carbs' && showNetCarbs
                  ? t('nutrition.netCarbs', 'Net Carbs')
                  : t(meta.label, meta.defaultLabel);

              return (
                <div key={key} className="whitespace-nowrap">
                  {label}: {displayVal}
                  {unit}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="space-y-4">
        <h3 className="text-lg font-semibold">
          {source === 'meal-management'
            ? t(
                'mealBuilder.addFoodOrMealToMealTitle',
                'Add Food or Meal to Meal'
              )
            : t('mealBuilder.addFoodToMealTitle', 'Add Food to Meal')}
        </h3>
        <Button
          onClick={() => {
            setMatchingIngredient(null);
            setShowFoodSearchDialog(true);
          }}
        >
          <Plus className="h-4 w-4 mr-2" />{' '}
          {t('mealBuilder.addFoodButton', 'Add Food')}
        </Button>
      </div>

      {showRecipeBook && source === 'meal-management' ? (
        <ImportedIngredientsPanel
          ingredients={ingredientsToMatch}
          onMatch={(ingredient) => {
            setMatchingIngredient(ingredient);
            setShowFoodSearchDialog(true);
          }}
          onSkip={(ingredient) =>
            setIngredientsToMatch((prev) =>
              prev.filter((i) => i !== ingredient)
            )
          }
        />
      ) : null}

      {selectedFoodForUnitSelection && (
        <FoodUnitSelector
          key={`${selectedFoodForUnitSelection.id}-${editingMealFood?.index}-${isFoodUnitSelectorOpen}`}
          food={selectedFoodForUnitSelection}
          open={isFoodUnitSelectorOpen}
          onOpenChange={(open) => {
            setIsFoodUnitSelectorOpen(open);
            if (!open) setMatchingIngredient(null);
          }}
          onSelect={handleFoodUnitSelected}
          initialQuantity={
            editingMealFood?.mealFood.quantity ??
            matchingIngredient?.quantity ??
            undefined
          }
          initialUnit={
            editingMealFood?.mealFood.unit ||
            editingMealFood?.mealFood.serving_unit ||
            matchingIngredient?.unit ||
            // A bare count ("2 eggs") is that many servings, never grams.
            (matchingIngredient?.quantity != null ? 'serving' : 'g')
          }
          preserveInitialAmountUnit={
            !editingMealFood && matchingIngredient?.quantity != null
          }
          initialVariantId={editingMealFood?.mealFood.variant_id}
        />
      )}

      <FoodSearchDialog
        key={matchingIngredient?.text ?? 'add-food'}
        open={showFoodSearchDialog}
        onOpenChange={(open) => {
          setShowFoodSearchDialog(open);
        }}
        initialSearchTerm={matchingIngredient?.name}
        // Linked sub-meals are a meal-template (recipe) concept: once a meal is
        // logged to the diary it is already flattened to leaf foods, so linking
        // another meal from the food-diary editor doesn't fit that model.
        hideMealTab={source === 'food-diary'}
        onFoodSelect={(item, type) => {
          setShowFoodSearchDialog(false);
          if (type === 'food') {
            handleAddFoodToMeal(item as Food);
          } else if (source === 'meal-management') {
            handleAddMealToMeal(item as Meal);
          } else {
            warn(
              loggingLevel,
              'Meal selected in FoodSearchDialog outside meal-management context; ignoring.'
            );
          }
        }}
        title={t('mealBuilder.addFoodToMealDialogTitle', 'Add Food to Meal')}
        description={t(
          'mealBuilder.addFoodToMealDialogDescription',
          'Search for a food or a saved meal to add as an ingredient.'
        )}
      />

      {selectedMealForQuantitySelection && (
        <MealUnitSelector
          meal={selectedMealForQuantitySelection}
          open={isMealUnitSelectorOpen}
          onOpenChange={(open) => {
            setIsMealUnitSelectorOpen(open);
            if (!open) {
              setMatchingIngredient(null);
              setSelectedMealForQuantitySelection(null);
              setEditingMealComponent(null);
            }
          }}
          onSelect={handleMealQuantitySelected}
          initialQuantity={
            editingMealComponent?.mealFood.quantity ??
            (editingMealComponent
              ? undefined
              : importedMealAmount(
                  matchingIngredient,
                  selectedMealForQuantitySelection
                )?.quantity)
          }
          initialUnit={
            editingMealComponent?.mealFood.unit ??
            (editingMealComponent
              ? undefined
              : importedMealAmount(
                  matchingIngredient,
                  selectedMealForQuantitySelection
                )?.unit)
          }
          title={
            editingMealComponent
              ? t('mealBuilder.editLinkedMealTitle', {
                  name: selectedMealForQuantitySelection.name,
                  defaultValue: `Edit ${selectedMealForQuantitySelection.name}`,
                })
              : t('mealBuilder.addLinkedMealTitle', {
                  name: selectedMealForQuantitySelection.name,
                  defaultValue: `Add ${selectedMealForQuantitySelection.name} to meal`,
                })
          }
          description={t(
            'mealBuilder.addLinkedMealDescription',
            'Select how much of this sub-meal to include as an ingredient.'
          )}
          confirmLabel={
            editingMealComponent
              ? t('mealBuilder.updateLinkedMeal', 'Update')
              : t('mealBuilder.addLinkedMeal', 'Add to Meal')
          }
        />
      )}

      <LinkedMealPreviewDialog
        mealId={viewingLinkedMealId}
        open={!!viewingLinkedMealId}
        onOpenChange={(open) => {
          if (!open) setViewingLinkedMealId(null);
        }}
      />

      {/*
        Notes come last, after the ingredients and nutrition totals: those are
        what this screen is for, and a full recipe above them would push them
        off-screen.
      */}
      {showRecipeBook && source === 'meal-management' ? (
        <RecipeDetailsEditor
          value={recipeDraft}
          onChange={setRecipeDraft}
          pendingTag={{
            value: pendingRecipeTag,
            onChange: setPendingRecipeTag,
          }}
          tagSuggestions={recipeTagSuggestions}
        />
      ) : null}
      {templateNotes ? (
        <div className="space-y-2">
          <Label>{t('mealBuilder.templateNotes', 'About this meal')}</Label>
          <div className="rounded-md border bg-muted/40 px-3 py-2 max-h-48 overflow-y-auto">
            <MarkdownView images={templateImages}>{templateNotes}</MarkdownView>
          </div>
        </div>
      ) : null}
      <div className="space-y-2">
        <Label htmlFor="mealNotes">
          {t('mealBuilder.mealNotes', 'Notes (Optional)')}
        </Label>
        <MarkdownEditor
          id="mealNotes"
          value={mealNotes}
          onChange={setMealNotes}
          placeholder={t(
            'mealBuilder.mealNotesPlaceholder',
            'e.g., the recipe, or how you prepare this'
          )}
          imageOptions={savedMealImageOptions}
        />
      </div>

      {source === 'food-diary' &&
        Boolean(foodEntryId) &&
        diaryTemplateYieldUnavailable &&
        templateYieldRetryError && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          >
            <span>
              {t(
                'mealBuilder.templateYieldLoadError',
                'Could not load recipe yield. Retry before updating this entry.'
              )}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={retryingTemplateYield}
              onClick={handleRetryTemplateYield}
            >
              {t('mealBuilder.retryLoad', 'Retry loading meal')}
            </Button>
          </div>
        )}

      <div className="flex justify-end space-x-2">
        <Button variant="outline" onClick={onCancel}>
          {t('common.cancel', 'Cancel')}
        </Button>
        <Button
          onClick={handleSaveMeal}
          disabled={
            source === 'food-diary' &&
            (!isConsumedQuantityValid ||
              (Boolean(foodEntryId) && diaryTemplateYieldUnavailable))
          }
        >
          {source === 'food-diary'
            ? t('mealBuilder.updateEntryButton', 'Update Entry')
            : t('mealBuilder.saveMealButton', 'Save Meal')}
        </Button>
      </div>
    </div>
  );
};

export default MealBuilder;
