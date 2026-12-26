import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { View, Text, TouchableOpacity, ScrollView, Alert } from 'react-native';
import Toast from 'react-native-toast-message';
import { useFocusEffect } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import { TouchableOpacity as GHTouchableOpacity } from 'react-native-gesture-handler';
import ReanimatedSwipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import { useCSSVariable } from 'uniwind';
import BottomSheetPicker from '../components/BottomSheetPicker';
import Button from '../components/ui/Button';
import FormInput from '../components/FormInput';
import MarkdownNotesField from '../components/MarkdownNotesField';
import { useMobileFeatures } from '../hooks/useMobileFeatures';
import RecipeBookOffView from '../components/recipes/RecipeBookOffView';
import RecipeDetailsFields, {
  type MobileRecipeDraft,
} from '../components/recipes/RecipeDetailsFields';
import {
  emptyRecipeDraft,
  recipeDraftFromMeal,
  recipeDraftToFields,
  type RecipeDraft,
  type RecipeDraftError,
  type ImportedRecipeIngredient,
} from '@workspace/shared';
import { usableFoodImages } from '../utils/foodImages';
import StatusView from '../components/StatusView';
import { FooterSaveBar } from '../components/FormScreenChrome';
import Icon from '../components/Icon';
import {
  useCreateMeal,
  useMeal,
  usePreferences,
  useUpdateMeal,
} from '../hooks';
import { useFoodLoggingPreferences } from '../hooks/useFoodLoggingPreferences';
import FoodImagePicker from '../components/FoodImagePicker';
import {
  pickerImagesDiffer,
  splitPickerImages,
  toSavedImages,
  type PickerImage,
} from '../utils/pickerImages';
import { consumePendingMealIngredientSelection } from '../services/mealBuilderSelection';
import { formatLocalizedNumber } from '../localization';
import ImportedIngredientsList from '../components/recipes/ImportedIngredientsList';
import AddIngredientSheet, {
  type AddIngredientSheetRef,
} from '../components/recipes/AddIngredientSheet';
import MealNutritionCard from '../components/recipes/MealNutritionCard';
import StepperInput from '../components/StepperInput';
import {
  mealIngredientDraftToFoodInfo,
  mealToFoodInfo,
} from '../types/foodInfo';
import type { MealFoodPayload, MealIngredientDraft } from '../types/meals';
import type { FoodUnitVariant } from '../types/foodUnitVariants';
import type { RootStackScreenProps } from '../types/navigation';
import {
  formatCaloriesDisplay,
  formatMacroDisplay,
  formatServingSizeDisplay,
} from '../utils/foodDetails';
import {
  buildMealIngredientDraftFromMealFood,
  linkedMealEditQuantity,
} from '../utils/mealBuilderDraft';
import { fetchMeal } from '../services/api/mealsApi';
import { mealDetailQueryKey } from '../hooks/queryKeys';
import {
  MEAL_SERVING_PRECISION,
  MEAL_SERVING_UNITS,
  calculateMealIngredientsWeightGrams,
  convertMealWeight,
  energyFromKcal,
  preferredMealWeightUnit,
  roundMealWeightForDisplay,
  toDisplayCarbs,
} from '@workspace/shared';
import {
  DECIMAL_INPUT_REGEX,
  parseDecimalInput,
  toFiniteNumber,
} from '../utils/numericInput';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';
import {
  useScreenHeader,
  type ScreenHeaderConfig,
} from '../hooks/useScreenHeader';
import { energyUnitLabel } from '../utils/energyUnit';
import { useEnergyUnit } from '../hooks/useEnergyUnit';
import type { TranslateFn } from '../localization/translateFn';

type MealAddScreenProps = RootStackScreenProps<'MealAdd'>;

const SERVING_UNIT_OPTIONS = MEAL_SERVING_UNITS.map((unit) => ({
  label: unit,
  value: unit,
}));

function getServingUnitLabel(unit: string, t: TranslateFn): string {
  const labels: Record<string, string> = {
    serving: t('mealBuilder.units.serving', { defaultValue: 'serving' }),
    g: t('mealBuilder.units.g', { defaultValue: 'g' }),
    ml: t('mealBuilder.units.ml', { defaultValue: 'ml' }),
    oz: t('mealBuilder.units.oz', { defaultValue: 'oz' }),
    cup: t('mealBuilder.units.cup', { defaultValue: 'cup' }),
    tbsp: t('mealBuilder.units.tbsp', { defaultValue: 'tbsp' }),
    tsp: t('mealBuilder.units.tsp', { defaultValue: 'tsp' }),
    piece: t('mealBuilder.units.piece', { defaultValue: 'piece' }),
  };
  return labels[unit] ?? unit;
}

interface MealTotals {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
}

function toMealTotals(ingredients: MealIngredientDraft[]): MealTotals {
  return ingredients.reduce<MealTotals>(
    (totals, ingredient) => {
      const servingSize = toFiniteNumber(ingredient.serving_size);
      const quantity = toFiniteNumber(ingredient.quantity);
      const scale = servingSize > 0 ? quantity / servingSize : 0;

      totals.calories += toFiniteNumber(ingredient.calories) * scale;
      totals.protein += toFiniteNumber(ingredient.protein) * scale;
      totals.carbs += toFiniteNumber(ingredient.carbs) * scale;
      totals.fat += toFiniteNumber(ingredient.fat) * scale;
      totals.fiber += toFiniteNumber(ingredient.dietary_fiber) * scale;
      return totals;
    },
    { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 }
  );
}

const mealIngredientToPayload = ({
  brand: _brand,
  ...ingredient
}: MealIngredientDraft): MealFoodPayload => ingredient;

// Mount only the active header so the off notice replaces the native Save
// action and the editor can restore it when the import resumes.
function MealFormHeader(config: ScreenHeaderConfig) {
  return useScreenHeader(config);
}

const MealAddScreen: React.FC<MealAddScreenProps> = ({ navigation, route }) => {
  const showRecipeBook = useMobileFeatures().isEnabled('recipeBook');
  const { t } = useTranslation();
  const energyUnit = useEnergyUnit();
  const { preferences } = usePreferences();
  const { carbDisplayBasis, foodServingUnit } = useFoodLoggingPreferences();
  const showNetCarbs =
    preferences?.show_net_carbs === true ||
    carbDisplayBasis === 'excluding_fiber';
  const localizedServingUnitOptions = useMemo(
    () =>
      SERVING_UNIT_OPTIONS.map((option) => ({
        ...option,
        label: getServingUnitLabel(option.value, t),
      })),
    [t]
  );
  const isEditMode = route.params?.mode === 'edit';
  const editMealId = isEditMode ? route.params.mealId : undefined;
  const usesNativeHeader = useNativeIOSHeadersActive();
  const queryClient = useQueryClient();
  const [accentColor, textMuted] = useCSSVariable([
    '--color-accent-primary',
    '--color-text-muted',
  ]) as [string, string];

  // A recipe read from a link, text or photo fills a new meal once, at mount.
  const importedRecipe = isEditMode ? undefined : route.params?.importedRecipe;
  const importedServings = importedRecipe?.servings
    ? String(importedRecipe.servings)
    : '1';
  const [mealName, setMealName] = useState(() => importedRecipe?.name ?? '');
  const [description, setDescription] = useState(
    () => importedRecipe?.description ?? ''
  );
  const [notes, setNotes] = useState('');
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
  const [recipeDraft, setRecipeDraft] =
    useState<MobileRecipeDraft>(initialRecipe);
  // The imported lines not yet matched to a food, and the one being matched
  // while food search is open (a ref, so setting it never re-runs the focus
  // effect before the search screen has opened).
  const [ingredientsToMatch, setIngredientsToMatch] = useState<
    ImportedRecipeIngredient[]
  >(() => importedRecipe?.ingredients ?? []);
  const matchingLine = useRef<ImportedRecipeIngredient | null>(null);
  // serving_size = quantity of ONE serving in serving_unit (e.g. 250 for 250 ml,
  // or 1 when unit is 'serving'). total_servings = yield count.
  const [servingSizeText, setServingSizeText] = useState('1');
  const [servingUnit, setServingUnit] = useState('serving');
  const [totalServingsText, setTotalServingsText] = useState(importedServings);
  // For non-serving units we ask the user for the BATCH amount and derive
  // total_servings = totalAmount / servingSize on save.
  const [totalAmountText, setTotalAmountText] = useState(importedServings);
  const [ingredients, setIngredients] = useState<MealIngredientDraft[]>([]);
  const ingredientsRevisionRef = useRef(0);
  const [pickerImages, setPickerImages] = useState<PickerImage[]>(() =>
    importedRecipe?.imageUrl ? toSavedImages([importedRecipe.imageUrl]) : []
  );
  const [initializedMealId, setInitializedMealId] = useState<string | null>(
    null
  );

  const { createMealAsync, isPending } = useCreateMeal();
  const {
    meal: editMeal,
    isLoading: isEditMealLoading,
    isError: isEditMealError,
    refetch,
  } = useMeal(editMealId, {
    enabled: isEditMode,
  });
  const { updateMealAsync, isPending: isUpdatePending } = useUpdateMeal({
    mealId: editMealId,
  });

  useEffect(() => {
    if (!isEditMode || !editMeal || initializedMealId === editMeal.id) return;

    // One-time form initialization from the async-loaded meal, guarded by its id.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMealName(editMeal.name);
    setDescription(editMeal.description ?? '');
    setNotes(editMeal.notes ?? '');
    const savedRecipe = recipeDraftFromMeal(editMeal);
    setInitialRecipe(savedRecipe);
    setRecipeDraft(savedRecipe);
    const loadedServingSize = editMeal.serving_size ?? 1;
    const loadedTotalServings = editMeal.total_servings ?? 1;
    setServingSizeText(String(loadedServingSize));
    setServingUnit(editMeal.serving_unit);
    setTotalServingsText(String(loadedTotalServings));
    // toPrecision(15) strips IEEE 754 artifacts (e.g. 1000 * 4.015 →
    // 4014.99999…) without losing real precision.
    setTotalAmountText(
      String(Number((loadedServingSize * loadedTotalServings).toPrecision(15)))
    );
    setIngredients(editMeal.foods.map(buildMealIngredientDraftFromMealFood));
    setPickerImages(toSavedImages(editMeal.images));
    setInitializedMealId(editMeal.id);
  }, [editMeal, initializedMealId, isEditMode]);

  useFocusEffect(
    useCallback(() => {
      const selection = consumePendingMealIngredientSelection();
      // Back from matching an imported line: a food added for it settles
      // the line; coming back without one leaves the line to match.
      const matchedLine = matchingLine.current;
      matchingLine.current = null;
      if (!selection) return;
      if (matchedLine && selection.ingredientIndex == null) {
        setIngredientsToMatch((lines) =>
          lines.filter((line) => line !== matchedLine)
        );
      }

      ingredientsRevisionRef.current += 1;
      setIngredients((currentIngredients) => {
        const nextIngredients = [...currentIngredients];
        if (
          selection.ingredientIndex != null &&
          selection.ingredientIndex >= 0 &&
          selection.ingredientIndex < nextIngredients.length
        ) {
          nextIngredients[selection.ingredientIndex] = selection.ingredient;
          return nextIngredients;
        }

        nextIngredients.push(selection.ingredient);
        return nextIngredients;
      });
    }, [])
  );

  const totals = useMemo(() => toMealTotals(ingredients), [ingredients]);
  const totalServingsCount = parseDecimalInput(totalServingsText) ?? 0;
  const preferredWeightUnit = preferredMealWeightUnit(foodServingUnit);
  const ingredientsWeightGrams = useMemo(
    () => calculateMealIngredientsWeightGrams(ingredients),
    [ingredients]
  );
  const estimatedTotalWeight =
    ingredientsWeightGrams > 0
      ? roundMealWeightForDisplay(
          convertMealWeight(ingredientsWeightGrams, 'g', preferredWeightUnit),
          preferredWeightUnit
        )
      : null;
  const parsedAmountForYield = parseDecimalInput(totalAmountText) ?? 0;
  const parsedSizeForYield = parseDecimalInput(servingSizeText) ?? 0;
  const effectiveYieldCount =
    servingUnit === 'serving'
      ? totalServingsCount
      : parsedSizeForYield > 0
        ? parsedAmountForYield / parsedSizeForYield
        : 0;
  const estimatedPerServingWeight =
    estimatedTotalWeight !== null && effectiveYieldCount > 1
      ? roundMealWeightForDisplay(
          estimatedTotalWeight / effectiveYieldCount,
          preferredWeightUnit
        )
      : null;

  const updateServingSize = (value: string) => {
    if (DECIMAL_INPUT_REGEX.test(value)) {
      setServingSizeText(value);
    }
  };

  const updateTotalServings = (value: string) => {
    if (DECIMAL_INPUT_REGEX.test(value)) {
      setTotalServingsText(value);
    }
  };

  const updateTotalAmount = (value: string) => {
    if (DECIMAL_INPUT_REGEX.test(value)) {
      setTotalAmountText(value);
    }
  };

  const handleServingUnitChange = (value: string) => {
    const previousUnit = servingUnit;
    setServingUnit(value);
    if (value === 'serving') {
      // Switching INTO serving-unit.
      // If coming from a quantity-based unit, derive total_servings from the
      // current Total Amount / Default Serving Size so the user's recipe
      // definition isn't silently lost when serving_size collapses to 1.
      if (previousUnit !== 'serving') {
        const parsedAmount = parseDecimalInput(totalAmountText);
        const parsedSize = parseDecimalInput(servingSizeText);
        if (parsedAmount && parsedSize && parsedAmount > 0 && parsedSize > 0) {
          setTotalServingsText(String(parsedAmount / parsedSize));
        }
      }
      setServingSizeText('1');
    } else if (previousUnit === 'serving') {
      // Switching OUT of serving-unit: seed Total Amount from total_servings × 1.
      setServingSizeText('1');
      setTotalAmountText(totalServingsText || '1');
    }
  };

  const removeIngredient = (index: number) => {
    ingredientsRevisionRef.current += 1;
    setIngredients((currentIngredients) =>
      currentIngredients.filter(
        (_, ingredientIndex) => ingredientIndex !== index
      )
    );
  };

  const addIngredientSheet = useRef<AddIngredientSheetRef>(null);

  const openIngredientPicker = () => {
    matchingLine.current = null;
    addIngredientSheet.current?.present();
  };

  const matchImportedLine = (index: number) => {
    const line = ingredientsToMatch[index];
    if (!line) return;
    matchingLine.current = line;
    addIngredientSheet.current?.present({ query: line.name, line });
  };

  // A food chosen in the sheet: added at once, settling the line it was for.
  const addFromSheet = (ingredient: MealIngredientDraft) => {
    const matchedLine = matchingLine.current;
    matchingLine.current = null;
    if (matchedLine) {
      setIngredientsToMatch((lines) =>
        lines.filter((line) => line !== matchedLine)
      );
    }
    setIngredients((current) => [...current, ingredient]);
  };

  // Full food search (online sources, meals, new foods) and the scanner hand
  // their food back through the focus effect, which settles the line too.
  const openFullFoodSearch = (query: string) => {
    navigation.push('FoodSearch', {
      pickerMode: 'meal-builder',
      subMeals: { excludeMealId: editMealId },
      ...(query ? { initialQuery: query } : {}),
    });
  };

  const openScanner = () => {
    navigation.push('FoodScan', { pickerMode: 'meal-builder', returnDepth: 1 });
  };

  const stepTotalServings = (delta: number) => {
    const current = parseDecimalInput(totalServingsText);
    const base = current != null && Number.isFinite(current) ? current : 1;
    setTotalServingsText(String(Math.max(1, Math.round(base) + delta)));
  };

  const formUntouched =
    !isEditMode &&
    !importedRecipe &&
    mealName.trim() === '' &&
    description.trim() === '' &&
    notes.trim() === '' &&
    ingredients.length === 0 &&
    pickerImages.length === 0 &&
    servingSizeText === '1' &&
    servingUnit === 'serving' &&
    totalServingsText === importedServings &&
    JSON.stringify(recipeDraft) === JSON.stringify(emptyRecipeDraft());

  const skipImportedLine = (index: number) => {
    setIngredientsToMatch((lines) => lines.filter((_, i) => i !== index));
  };

  const editIngredient = (
    ingredient: MealIngredientDraft,
    ingredientIndex: number
  ) => {
    if (ingredient.item_type === 'meal') {
      const childMealId = ingredient.child_meal_id;
      // A deleted child stays as a snapshot: only Remove makes sense.
      if (!childMealId) {
        showIngredientMenu(ingredient, ingredientIndex);
        return;
      }
      const startRevision = ingredientsRevisionRef.current;
      void (async () => {
        try {
          const child = await queryClient.fetchQuery({
            queryKey: mealDetailQueryKey(childMealId),
            queryFn: () => fetchMeal(childMealId),
          });
          if (ingredientsRevisionRef.current !== startRevision) {
            return;
          }
          if (!navigation.isFocused()) {
            return;
          }
          navigation.navigate('FoodEntryAdd', {
            item: mealToFoodInfo(child),
            pickerMode: 'meal-builder',
            ingredientIndex,
            returnDepth: 1,
            initialQuantity: linkedMealEditQuantity(ingredient, child),
          });
        } catch {
          Toast.show({
            type: 'error',
            text1: t('mealBuilder.linkedMeal', { defaultValue: 'Linked meal' }),
            text2: t('mealBuilder.linkedMealLoadFailed', {
              defaultValue: "Couldn't load this linked meal. Try again.",
            }),
          });
        }
      })();
      return;
    }
    // Pass the ingredient's stored unit snapshot as a selectedVariantOverride so
    // FoodEntryAdd opens with the actual unit/nutrition rather than the default variant.
    const variantOverride: FoodUnitVariant = {
      id: ingredient.variant_id || undefined,
      serving_size: ingredient.serving_size,
      serving_unit: ingredient.serving_unit,
      calories: ingredient.calories,
      protein: ingredient.protein,
      carbs: ingredient.carbs,
      fat: ingredient.fat,
      dietary_fiber: ingredient.dietary_fiber,
      saturated_fat: ingredient.saturated_fat,
      sodium: ingredient.sodium,
      sugars: ingredient.sugars,
      trans_fat: ingredient.trans_fat,
      potassium: ingredient.potassium,
      calcium: ingredient.calcium,
      iron: ingredient.iron,
      caffeine_mg: ingredient.caffeine_mg,
      water_ml: ingredient.water_ml,
      alcohol_g: ingredient.alcohol_g,
      added_sugars: ingredient.added_sugars,
      cholesterol: ingredient.cholesterol,
      vitamin_a: ingredient.vitamin_a,
      vitamin_c: ingredient.vitamin_c,
    };
    navigation.navigate('FoodEntryAdd', {
      item: mealIngredientDraftToFoodInfo(ingredient),
      pickerMode: 'meal-builder',
      ingredientIndex,
      returnDepth: 1,
      selectedVariantOverride: variantOverride,
    });
  };

  const showIngredientMenu = (
    ingredient: MealIngredientDraft,
    ingredientIndex: number
  ) => {
    Alert.alert(
      ingredient.food_name || t('addSheet.food', { defaultValue: 'Food' }),
      undefined,
      [
        ...(ingredient.item_type === 'meal' && !ingredient.child_meal_id
          ? []
          : [
              {
                text: t('common.edit', { defaultValue: 'Edit' }),
                onPress: () => editIngredient(ingredient, ingredientIndex),
              },
            ]),
        {
          text: t('common.delete', { defaultValue: 'Delete' }),
          style: 'destructive',
          onPress: () => removeIngredient(ingredientIndex),
        },
        {
          text: t('common.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
      ]
    );
  };

  const handleSaveMeal = async () => {
    const trimmedMealName = mealName.trim();

    // Derive the persisted fields based on the unit:
    //   - 'serving': user typed Total Servings directly; serving_size = 1.
    //   - other:    user typed Total Amount + Default Serving Size; derive
    //               total_servings = totalAmount / servingSize.
    let parsedServingSize: number | null;
    let parsedTotalServings: number | null;
    if (servingUnit === 'serving') {
      parsedServingSize = 1;
      parsedTotalServings = parseDecimalInput(totalServingsText);
    } else {
      parsedServingSize = parseDecimalInput(servingSizeText);
      const parsedTotalAmount = parseDecimalInput(totalAmountText);
      parsedTotalServings =
        parsedServingSize && parsedTotalAmount && parsedServingSize > 0
          ? Number(
              (parsedTotalAmount / parsedServingSize).toFixed(
                MEAL_SERVING_PRECISION
              )
            )
          : null;
    }

    if (!trimmedMealName) {
      Toast.show({
        type: 'error',
        text1: t('mealBuilder.errors.missingNameTitle', {
          defaultValue: 'Missing meal name',
        }),
        text2: t('mealBuilder.errors.missingNameMessage', {
          defaultValue: 'Please enter a name for your meal.',
        }),
      });
      return;
    }

    if (!parsedServingSize || parsedServingSize <= 0) {
      Toast.show({
        type: 'error',
        text1: t('mealBuilder.errors.invalidServingSizeTitle', {
          defaultValue: 'Invalid serving size',
        }),
        text2: t('mealBuilder.errors.invalidServingSizeMessage', {
          defaultValue: 'Default serving size must be greater than zero.',
        }),
      });
      return;
    }

    if (!parsedTotalServings || parsedTotalServings <= 0) {
      Toast.show({
        type: 'error',
        text1:
          servingUnit === 'serving'
            ? t('mealBuilder.errors.invalidTotalServingsTitle', {
                defaultValue: 'Invalid total servings',
              })
            : t('mealBuilder.errors.invalidTotalAmountTitle', {
                defaultValue: 'Invalid total amount',
              }),
        text2:
          servingUnit === 'serving'
            ? t('mealBuilder.errors.invalidTotalServingsMessage', {
                defaultValue: 'Total servings must be greater than zero.',
              })
            : t('mealBuilder.errors.invalidTotalAmountMessage', {
                defaultValue: 'Total amount must be greater than zero.',
              }),
      });
      return;
    }

    if (!ingredients.length) {
      Toast.show({
        type: 'error',
        text1: t('mealBuilder.errors.noIngredientsTitle', {
          defaultValue: 'No ingredients yet',
        }),
        text2: t('mealBuilder.errors.noIngredientsMessage', {
          defaultValue: 'Add at least one food before saving this meal.',
        }),
      });
      return;
    }

    // A linked meal row has no variant; a deleted child stays as a snapshot.
    if (
      ingredients.some(
        (ingredient) =>
          ingredient.item_type !== 'meal' && !ingredient.variant_id
      )
    ) {
      Toast.show({
        type: 'error',
        text1: t('mealBuilder.errors.missingIngredientTitle', {
          defaultValue: 'Missing ingredient data',
        }),
        text2: t('mealBuilder.errors.missingIngredientMessage', {
          defaultValue:
            'One of the selected foods is missing a serving variant. Please re-add it.',
        }),
      });
      return;
    }

    const recipeErrorText = (error: RecipeDraftError): string => {
      switch (error) {
        case 'prepMinutes':
          return t('recipes.errors.prepMinutes', {
            defaultValue:
              'Prep time must be a whole number of minutes, up to a week.',
          });
        case 'cookMinutes':
          return t('recipes.errors.cookMinutes', {
            defaultValue:
              'Cook time must be a whole number of minutes, up to a week.',
          });
        case 'sourceUrl':
          return t('recipes.errors.sourceUrl', {
            defaultValue:
              'The source link must start with http:// or https://.',
          });
        case 'timer':
          return t('recipes.errors.timer', {
            defaultValue:
              'A step timer must be a number of minutes, up to a day.',
          });
        case 'steps':
          return t('recipes.errors.steps', {
            defaultValue:
              'One of the recipe steps is too long, or there are too many steps.',
          });
      }
    };
    // Omitted fields keep the saved recipe intact when editing a meal.
    const recipe = showRecipeBook ? recipeDraftToFields(recipeDraft) : null;
    if (recipe && !recipe.ok) {
      Toast.show({
        type: 'error',
        text1: t('recipes.errors.title', {
          defaultValue: 'Check the recipe',
        }),
        text2: recipeErrorText(recipe.error),
      });
      return;
    }

    try {
      const payload = {
        name: trimmedMealName,
        description: description.trim() || null,
        notes: notes.trim() || null,
        serving_size: parsedServingSize,
        serving_unit: servingUnit,
        total_servings: parsedTotalServings,
        ...recipe?.fields,
        foods: ingredients.map(mealIngredientToPayload),
      };

      // Only send images on edit when they changed: a supplied `images` array
      // is authoritative server-side and deletes anything omitted.
      const imageArgs = isEditMode
        ? pickerImagesDiffer(pickerImages, editMeal?.images)
          ? splitPickerImages(pickerImages)
          : undefined
        : pickerImages.length > 0
          ? splitPickerImages(pickerImages)
          : undefined;

      if (isEditMode) {
        await updateMealAsync(payload, imageArgs);
      } else {
        await createMealAsync(
          {
            ...payload,
            is_public: false,
          },
          imageArgs
        );
      }
      navigation.goBack();
    } catch {
      // Error toast is handled in the mutation hook.
    }
  };

  const isSaving = isPending || isUpdatePending;

  // Keep this draft and its focus handler alive while the picker is on top.
  // A selection returning after a preference refresh belongs to this meal.
  if (
    !showRecipeBook &&
    (importedRecipe ||
      JSON.stringify(recipeDraft) !== JSON.stringify(initialRecipe))
  ) {
    return (
      <RecipeBookOffView
        modal
        paused
        onDiscardChanges={
          importedRecipe ? undefined : () => setRecipeDraft(initialRecipe)
        }
      />
    );
  }

  const header = (
    <MealFormHeader
      topInset="android-only"
      title={
        isEditMode
          ? t('mealBuilder.editTitle', { defaultValue: 'Edit Meal' })
          : t('mealBuilder.createTitle', { defaultValue: 'Create Meal' })
      }
      left={{
        kind: 'dismiss',
        onPress: () => navigation.goBack(),
        disabled: isSaving,
        identifier: isEditMode ? 'meal-edit-cancel' : 'meal-create-cancel',
      }}
      right={{
        kind: 'primary',
        label: t('common.save', { defaultValue: 'Save' }),
        busyLabel: t('common.saving', { defaultValue: 'Saving…' }),
        busy: isSaving,
        disabled: isSaving,
        placement: 'native-only',
        onPress: () => void handleSaveMeal(),
        identifier: isEditMode ? 'meal-edit-save' : 'meal-create-save',
      }}
    />
  );

  if (isEditMode && isEditMealLoading && !editMeal) {
    return (
      <View className="flex-1 bg-background">
        {header}
        <StatusView
          loading
          title={t('mealBuilder.loading', { defaultValue: 'Loading meal...' })}
        />
      </View>
    );
  }

  if (isEditMode && (isEditMealError || !editMeal)) {
    return (
      <View className="flex-1 bg-background">
        {header}
        <StatusView
          icon="alert-circle"
          iconTone="danger"
          iconSize={64}
          title={t('mealBuilder.loadErrorTitle', {
            defaultValue: 'Failed to load meal',
          })}
          subtitle={t('common.connectionRetry', {
            defaultValue: 'Please check your connection and try again.',
          })}
          action={{
            label: t('common.retry', { defaultValue: 'Retry' }),
            onPress: () => void refetch(),
            variant: 'primary',
          }}
        />
      </View>
    );
  }

  return (
    <View className="flex-1 bg-background">
      {header}

      <ScrollView
        className="flex-1"
        contentContainerClassName="px-4 pt-4 pb-8 gap-4"
        keyboardShouldPersistTaps="handled"
      >
        <View className="bg-surface rounded-xl p-4 gap-4 shadow-sm">
          <FoodImagePicker
            items={pickerImages}
            onItemsChange={setPickerImages}
            disabled={isSaving}
          />

          <View className="gap-1.5">
            <Text className="text-text-secondary text-sm font-medium">
              {t('mealBuilder.mealName', { defaultValue: 'Meal Name' })} *
            </Text>
            <FormInput
              placeholder={t('mealBuilder.mealNamePlaceholder', {
                defaultValue: 'e.g. Chicken Rice Bowl',
              })}
              value={mealName}
              onChangeText={setMealName}
              returnKeyType="done"
            />
          </View>

          <View className="gap-1.5">
            <Text className="text-text-secondary text-sm font-medium">
              {t('mealBuilder.descriptionOptional', {
                defaultValue: 'Description (optional)',
              })}
            </Text>
            <FormInput
              placeholder={t('mealBuilder.descriptionPlaceholder', {
                defaultValue: 'Notes about this meal',
              })}
              value={description}
              onChangeText={setDescription}
              multiline
            />
          </View>

          {/* Top row: count-or-amount + unit selector */}
          <View className="flex-row gap-3">
            <View className="flex-1 gap-1.5">
              {servingUnit === 'serving' ? (
                <>
                  <Text className="text-text-secondary text-sm font-medium">
                    {t('mealBuilder.totalServings', {
                      defaultValue: 'Total Servings',
                    })}{' '}
                    *
                  </Text>
                  <StepperInput
                    placeholder="1"
                    value={totalServingsText}
                    onChangeText={updateTotalServings}
                    onDecrement={() => stepTotalServings(-1)}
                    onIncrement={() => stepTotalServings(1)}
                    keyboardType="decimal-pad"
                    accessibilityLabels={{
                      decrement: t('mealBuilder.fewerServings', {
                        defaultValue: 'Fewer servings',
                      }),
                      input: t('mealBuilder.totalServings', {
                        defaultValue: 'Total Servings',
                      }),
                      increment: t('mealBuilder.moreServings', {
                        defaultValue: 'More servings',
                      }),
                    }}
                  />
                </>
              ) : (
                <>
                  <Text className="text-text-secondary text-sm font-medium">
                    {t('mealBuilder.totalAmount', {
                      defaultValue: 'Total Amount ({{unit}}) *',
                      unit: getServingUnitLabel(servingUnit, t),
                    })}
                  </Text>
                  <FormInput
                    placeholder="1"
                    value={totalAmountText}
                    onChangeText={updateTotalAmount}
                    keyboardType="decimal-pad"
                    returnKeyType="done"
                  />
                </>
              )}
            </View>
            <View className="flex-1 gap-1.5">
              <Text className="text-text-secondary text-sm font-medium">
                {t('mealBuilder.unit', { defaultValue: 'Unit' })}
              </Text>
              <BottomSheetPicker
                value={servingUnit}
                options={localizedServingUnitOptions}
                onSelect={handleServingUnitChange}
                title={t('mealBuilder.selectUnit', {
                  defaultValue: 'Select Unit',
                })}
                renderTrigger={({ onPress, selectedOption }) => (
                  <TouchableOpacity
                    onPress={onPress}
                    activeOpacity={0.7}
                    accessibilityRole="button"
                    accessibilityLabel={t('mealBuilder.unitPickerLabel', {
                      defaultValue: 'Unit, {{unit}}',
                      unit: getServingUnitLabel(servingUnit, t),
                    })}
                    accessibilityHint={t('common.openSelectionMenu', {
                      defaultValue: 'Opens selection menu',
                    })}
                    className="bg-raised rounded-lg border border-border-subtle px-3 py-2.5 flex-row items-center justify-between"
                    style={{ minHeight: 44 }}
                  >
                    <Text
                      className="text-text-primary"
                      style={{ fontSize: 16 }}
                    >
                      {selectedOption?.label ??
                        getServingUnitLabel(servingUnit, t)}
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

          {/* Bottom row: Serving Size — only for non-serving units. Short
              label "Serving Size (unit) *" fits the half-width column, so we
              use the same layout as Total Amount / Unit above. */}
          {servingUnit !== 'serving' && (
            <View className="flex-row gap-3">
              <View className="flex-1 gap-1.5">
                <Text className="text-text-secondary text-sm font-medium">
                  {t('mealBuilder.servingSize', {
                    defaultValue: 'Serving Size ({{unit}}) *',
                    unit: getServingUnitLabel(servingUnit, t),
                  })}
                </Text>
                <FormInput
                  placeholder="1"
                  value={servingSizeText}
                  onChangeText={updateServingSize}
                  keyboardType="decimal-pad"
                  returnKeyType="done"
                />
              </View>
              <View className="flex-1" />
            </View>
          )}
          {estimatedTotalWeight !== null ? (
            <Text className="text-text-muted text-xs">
              {estimatedPerServingWeight !== null
                ? t('mealWeight.estimatedWeightPerServing', {
                    total: formatLocalizedNumber(estimatedTotalWeight),
                    perServing: formatLocalizedNumber(
                      estimatedPerServingWeight
                    ),
                    unit: preferredWeightUnit,
                    defaultValue:
                      'Estimated weight: ~{{total}} {{unit}} total · ~{{perServing}} {{unit}} / serving',
                  })
                : t('mealWeight.estimatedWeightTotal', {
                    total: formatLocalizedNumber(estimatedTotalWeight),
                    unit: preferredWeightUnit,
                    defaultValue: 'Estimated weight: ~{{total}} {{unit}} total',
                  })}
            </Text>
          ) : null}
        </View>

        {ingredients.length > 0 ? (
          <MealNutritionCard
            totals={
              showNetCarbs
                ? {
                    ...totals,
                    carbs: toDisplayCarbs(
                      totals.carbs,
                      totals.fiber,
                      'excluding_fiber'
                    ),
                  }
                : totals
            }
            servings={totalServingsCount}
          />
        ) : null}

        <View className="bg-surface rounded-xl p-4 gap-3 shadow-sm">
          <View className="flex-row items-center justify-between gap-2">
            <View className="flex-row items-center gap-2">
              <Text className="text-text-primary text-lg font-semibold">
                {t('mealBuilder.ingredientsTitle', {
                  defaultValue: 'Ingredients',
                })}
              </Text>
              {ingredients.length > 0 ? (
                <View className="rounded-full bg-raised px-2 py-0.5">
                  <Text className="text-xs font-semibold text-text-secondary">
                    {formatLocalizedNumber(ingredients.length)}
                  </Text>
                </View>
              ) : null}
            </View>
            <Button
              variant="ghost"
              onPress={openIngredientPicker}
              className="min-h-11 flex-row items-center gap-1.5 px-2"
              accessibilityLabel={t('mealBuilder.addFood', {
                defaultValue: 'Add Food',
              })}
            >
              <Icon name="add" size={16} color={accentColor} />
              <Text className="text-accent-primary text-sm font-semibold">
                {t('mealBuilder.addFood', { defaultValue: 'Add Food' })}
              </Text>
            </Button>
          </View>

          {ingredients.length > 0 ? (
            <View>
              {ingredients.map((ingredient, index) => {
                const servingSize = toFiniteNumber(ingredient.serving_size);
                const quantity = toFiniteNumber(ingredient.quantity);
                const scale = servingSize > 0 ? quantity / servingSize : 0;
                const ingredientCalories = formatCaloriesDisplay(
                  energyFromKcal(
                    toFiniteNumber(ingredient.calories) * scale,
                    energyUnit
                  )
                );
                const ingredientProtein = formatMacroDisplay(
                  toFiniteNumber(ingredient.protein) * scale
                );
                const ingredientCarbs = formatMacroDisplay(
                  showNetCarbs
                    ? toDisplayCarbs(
                        toFiniteNumber(ingredient.carbs) * scale,
                        toFiniteNumber(ingredient.dietary_fiber) * scale,
                        'excluding_fiber'
                      )
                    : toFiniteNumber(ingredient.carbs) * scale
                );
                const ingredientFat = formatMacroDisplay(
                  toFiniteNumber(ingredient.fat) * scale
                );
                const isFirst = index === 0;
                const ingredientKey =
                  ingredient.item_type === 'meal'
                    ? `meal-${ingredient.child_meal_id ?? ingredient.food_name}-${index}`
                    : `${ingredient.food_id}-${ingredient.variant_id}-${index}`;

                return (
                  <ReanimatedSwipeable
                    key={ingredientKey}
                    overshootRight={false}
                    rightThreshold={40}
                    renderRightActions={() => (
                      <View className="pl-3 py-1" style={{ width: 84 }}>
                        <TouchableOpacity
                          className="bg-bg-danger rounded-lg flex-1 justify-center items-center"
                          onPress={() => removeIngredient(index)}
                          activeOpacity={0.7}
                          accessibilityLabel={t(
                            'mealBuilder.removeIngredient',
                            {
                              defaultValue: 'Remove {{name}}',
                              name:
                                ingredient.food_name ||
                                t('mealBuilder.ingredient', {
                                  defaultValue: 'ingredient',
                                }),
                            }
                          )}
                          accessibilityRole="button"
                        >
                          <Text className="text-text-danger font-semibold text-sm">
                            {t('common.delete', { defaultValue: 'Delete' })}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    )}
                  >
                    <GHTouchableOpacity
                      activeOpacity={0.7}
                      onPress={() => editIngredient(ingredient, index)}
                      onLongPress={() => showIngredientMenu(ingredient, index)}
                      accessibilityLabel={t('mealBuilder.editIngredient', {
                        defaultValue: 'Edit {{name}}',
                        name:
                          ingredient.food_name ||
                          t('mealBuilder.ingredient', {
                            defaultValue: 'ingredient',
                          }),
                      })}
                      accessibilityRole="button"
                      className="bg-surface"
                    >
                      <View
                        className={`flex-row items-start justify-between gap-3 py-3 ${
                          isFirst ? '' : 'border-t border-border-subtle'
                        }`}
                      >
                        <View className="flex-1">
                          <Text
                            numberOfLines={1}
                            ellipsizeMode="tail"
                            className="text-text-primary text-base font-semibold"
                          >
                            {ingredient.food_name ||
                              t('addSheet.food', { defaultValue: 'Food' })}
                            {ingredient.brand ? (
                              <Text className="text-text-secondary font-normal">
                                {' \u00b7 '}
                                {ingredient.brand}
                              </Text>
                            ) : null}
                          </Text>
                          {ingredient.item_type === 'meal' ? (
                            <View
                              className="self-start rounded-full px-2 py-0.5 mt-1"
                              style={{ backgroundColor: `${textMuted}1A` }}
                            >
                              <Text
                                className="text-xs font-medium"
                                style={{ color: textMuted }}
                              >
                                {t('mealBuilder.linkedMeal', {
                                  defaultValue: 'Linked meal',
                                })}
                              </Text>
                            </View>
                          ) : null}
                          <Text className="text-text-muted text-sm mt-1">
                            {ingredientProtein}g{' '}
                            {t('nutrition.protein', {
                              defaultValue: 'protein',
                            })}
                            {' \u00b7 '}
                            {ingredientCarbs}g{' '}
                            {showNetCarbs
                              ? t('mealDetail.netCarbs', {
                                  defaultValue: 'net carbs',
                                })
                              : t('nutrition.carbs', { defaultValue: 'carbs' })}
                            {' \u00b7 '}
                            {ingredientFat}g{' '}
                            {t('nutrition.fat', { defaultValue: 'fat' })}
                          </Text>
                        </View>
                        <View className="items-end">
                          <Text className="text-text-primary text-base font-semibold">
                            {ingredientCalories}{' '}
                            {energyUnitLabel(energyUnit, t)}
                          </Text>
                          <Text className="text-text-muted text-sm mt-1">
                            {formatServingSizeDisplay(quantity)}{' '}
                            {getServingUnitLabel(
                              ingredient.unit ||
                                ingredient.serving_unit ||
                                'serving',
                              t
                            )}
                          </Text>
                        </View>
                      </View>
                    </GHTouchableOpacity>
                  </ReanimatedSwipeable>
                );
              })}
            </View>
          ) : null}

          <ImportedIngredientsList
            ingredients={ingredientsToMatch}
            onMatch={matchImportedLine}
            onSkip={skipImportedLine}
          />

          {ingredients.length === 0 ? (
            <Text className="text-sm text-text-secondary">
              {t('mealBuilder.noIngredients', {
                defaultValue:
                  'Add the foods that go into this meal. Its nutrition is worked out from them.',
              })}
            </Text>
          ) : null}

          {showRecipeBook && formUntouched ? (
            <Button
              variant="secondary"
              onPress={() => navigation.replace('RecipeSourceImport')}
              className="flex-row items-center justify-center gap-2"
            >
              <Icon name="link" size={16} color={accentColor} />
              <Text className="text-accent-primary text-sm font-semibold">
                {t('mealBuilder.importRecipe', {
                  defaultValue: 'Import a recipe from a link, text or photo',
                })}
              </Text>
            </Button>
          ) : null}
        </View>

        {/*
          Last, after the ingredients and nutrition totals: those are what
          this screen is for, and a full recipe above them would push them
          off-screen.
        */}
        <View className="bg-surface rounded-xl p-4 shadow-sm">
          {showRecipeBook && (
            <RecipeDetailsFields
              value={recipeDraft}
              onChange={setRecipeDraft}
            />
          )}

          <View className={showRecipeBook ? 'mt-4' : undefined}>
            <MarkdownNotesField
              images={usableFoodImages(editMeal?.images)}
              value={notes}
              onCommit={setNotes}
              label={t('mealBuilder.notes', {
                defaultValue: 'Notes (optional)',
              })}
              placeholder={t('mealBuilder.notesPlaceholder', {
                defaultValue: 'e.g. the recipe, or how you prepare this',
              })}
            />
          </View>
        </View>
      </ScrollView>

      <AddIngredientSheet
        ref={addIngredientSheet}
        onAdd={addFromSheet}
        onMoreSources={openFullFoodSearch}
        onScan={openScanner}
        onClose={() => {
          matchingLine.current = null;
        }}
      />

      {!usesNativeHeader && (
        /* Sticky footer */
        <FooterSaveBar
          onPress={() => {
            void handleSaveMeal();
          }}
          disabled={isSaving}
          busy={isSaving}
          label={
            isSaving
              ? t('common.saving', { defaultValue: 'Saving…' })
              : t('common.save', { defaultValue: 'Save' })
          }
        />
      )}
    </View>
  );
};

export default MealAddScreen;
