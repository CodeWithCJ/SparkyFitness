import {
  forwardRef,
  useCallback,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { ActivityIndicator, Text, TouchableOpacity, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  BottomSheetModal,
  BottomSheetScrollView,
  BottomSheetTextInput,
} from '@gorhom/bottom-sheet';
import { useCSSVariable } from 'uniwind';
import {
  energyFromKcal,
  importedLineAmount,
  type ImportedRecipeIngredient,
} from '@workspace/shared';
import Button from '../ui/Button';
import Icon from '../Icon';
import {
  sheetContainer,
  useSheetBackdrop,
  useSheetHardwareBack,
} from '../ui/sheetChrome';
import { useFoodSearch } from '../../hooks/useFoodSearch';
import { useFoods } from '../../hooks/useFoods';
import { useFoodVariants } from '../../hooks/useFoodVariants';
import { useEnergyUnit } from '../../hooks/useEnergyUnit';
import { energyUnitLabel } from '../../utils/energyUnit';
import {
  formatCaloriesDisplay,
  formatMacroDisplay,
  formatServingSizeDisplay,
  localVariantToUnitVariant,
  unitVariantToDisplayValues,
} from '../../utils/foodDetails';
import {
  buildMealIngredientDraft,
  buildMealIngredientDraftFromSavedFood,
} from '../../utils/mealBuilderDraft';
import { parseDecimalInput } from '../../utils/numericInput';
import type { FoodItem, FoodVariantDetail } from '../../types/foods';
import type { MealIngredientDraft } from '../../types/meals';

export interface AddIngredientSheetOptions {
  /** Text the search starts with. */
  query?: string;
  /** The imported recipe line this food is for; its amount fills the portion. */
  line?: ImportedRecipeIngredient;
}

export interface AddIngredientSheetRef {
  present: (options?: AddIngredientSheetOptions) => void;
  dismiss: () => void;
}

interface AddIngredientSheetProps {
  onAdd: (ingredient: MealIngredientDraft) => void;
  /** Open full food search (online sources, meals, new food) with the query. */
  onMoreSources: (query: string) => void;
  onScan: () => void;
  /** Called when the sheet is closed without adding a food or moving on. */
  onClose?: () => void;
}

/** The serving a portion is measured in: a saved variant or the default one. */
type Serving = Pick<
  FoodVariantDetail,
  'serving_size' | 'serving_unit' | 'calories' | 'protein' | 'carbs' | 'fat'
> & { id?: string };

function scaled(serving: Serving, amount: number) {
  const factor = serving.serving_size > 0 ? amount / serving.serving_size : 0;
  return {
    calories: serving.calories * factor,
    protein: serving.protein * factor,
    carbs: serving.carbs * factor,
    fat: serving.fat * factor,
  };
}

function defaultAmount(serving: Serving, line?: ImportedRecipeIngredient) {
  const amount = line ? importedLineAmount(line, serving) : null;
  return formatServingSizeDisplay(amount ?? serving.serving_size);
}

/**
 * Adds a food to a meal without leaving the meal editor: search saved foods
 * (recent ones before typing), pick the serving and amount, add. Online
 * sources, the scanner and new foods stay one tap away in full food search.
 */
const AddIngredientSheet = forwardRef<
  AddIngredientSheetRef,
  AddIngredientSheetProps
>(({ onAdd, onMoreSources, onScan, onClose }, ref) => {
  const { t } = useTranslation();
  const energyUnit = useEnergyUnit();
  const sheetRef = useRef<BottomSheetModal>(null);
  // Set once the sheet adds a food or hands over to another screen, so its
  // closing is not read as a cancel.
  const handedOff = useRef(false);
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [line, setLine] = useState<ImportedRecipeIngredient | undefined>();
  const [selected, setSelected] = useState<FoodItem | null>(null);
  const [variantId, setVariantId] = useState<string | undefined>();
  const [amountText, setAmountText] = useState('');
  const [accent, surface, textMuted, proteinColor, carbsColor, fatColor] =
    useCSSVariable([
      '--color-accent-primary',
      '--color-surface',
      '--color-text-muted',
      '--color-macro-protein',
      '--color-macro-carbs',
      '--color-macro-fat',
    ]) as [string, string, string, string, string, string];

  const { searchResults, isSearching, isSearchActive } = useFoodSearch(query, {
    enabled: isOpen,
  });
  const { recentFoods } = useFoods({ enabled: isOpen });
  const { variants } = useFoodVariants(selected?.id ?? '', {
    enabled: isOpen && !!selected,
  });

  useImperativeHandle(ref, () => ({
    present: (options) => {
      handedOff.current = false;
      setQuery(options?.query ?? '');
      setLine(options?.line);
      setSelected(null);
      setVariantId(undefined);
      setAmountText('');
      sheetRef.current?.present();
    },
    dismiss: () => sheetRef.current?.dismiss(),
  }));

  const close = useCallback(() => sheetRef.current?.dismiss(), []);
  useSheetHardwareBack(isOpen, close);
  const renderBackdrop = useSheetBackdrop();

  const servings: Serving[] =
    variants && variants.length > 0
      ? variants
      : selected
        ? [selected.default_variant]
        : [];
  const serving =
    servings.find((option) => option.id === variantId) ??
    servings.find((option) => option.id === selected?.default_variant.id) ??
    servings[0];

  const choose = (food: FoodItem) => {
    setSelected(food);
    setVariantId(food.default_variant.id);
    setAmountText(defaultAmount(food.default_variant, line));
  };

  const chooseServing = (option: Serving) => {
    setVariantId(option.id);
    setAmountText(defaultAmount(option, line));
  };

  const amount = parseDecimalInput(amountText);
  const validAmount = amount != null && Number.isFinite(amount) && amount > 0;

  const add = () => {
    if (!selected || !serving || !validAmount) return;
    const fetched = variants?.find((variant) => variant.id === serving.id);
    const ingredient = fetched
      ? buildMealIngredientDraft({
          foodId: selected.id,
          variantId: fetched.id,
          quantity: amount,
          unit: fetched.serving_unit,
          foodName: selected.name,
          brand: selected.brand,
          values: unitVariantToDisplayValues(
            localVariantToUnitVariant(fetched)
          ),
        })
      : buildMealIngredientDraftFromSavedFood(selected, amount);
    handedOff.current = true;
    onAdd(ingredient);
    sheetRef.current?.dismiss();
  };

  const energyLabel = energyUnitLabel(energyUnit, t);
  const foods = isSearchActive ? searchResults : recentFoods;
  const preview = serving && validAmount ? scaled(serving, amount) : null;

  const macroLine = (values: {
    protein: number;
    carbs: number;
    fat: number;
  }) => (
    <View className="flex-row gap-3">
      <Text className="text-xs font-medium" style={{ color: proteinColor }}>
        {t('recipes.addIngredient.protein', {
          defaultValue: 'P: {{value}} g',
          value: formatMacroDisplay(values.protein),
        })}
      </Text>
      <Text className="text-xs font-medium" style={{ color: carbsColor }}>
        {t('recipes.addIngredient.carbs', {
          defaultValue: 'C: {{value}} g',
          value: formatMacroDisplay(values.carbs),
        })}
      </Text>
      <Text className="text-xs font-medium" style={{ color: fatColor }}>
        {t('recipes.addIngredient.fat', {
          defaultValue: 'F: {{value}} g',
          value: formatMacroDisplay(values.fat),
        })}
      </Text>
    </View>
  );

  return (
    <BottomSheetModal
      ref={sheetRef}
      snapPoints={['92%']}
      enableDynamicSizing={false}
      keyboardBehavior="interactive"
      keyboardBlurBehavior="restore"
      android_keyboardInputMode="adjustResize"
      containerComponent={sheetContainer}
      backdropComponent={renderBackdrop}
      backgroundStyle={{ backgroundColor: surface }}
      handleIndicatorStyle={{ backgroundColor: textMuted }}
      onAnimate={(_from, to) => {
        if (to >= 0) setIsOpen(true);
      }}
      onChange={(index) => {
        if (index >= 0) setIsOpen(true);
      }}
      onDismiss={() => {
        setIsOpen(false);
        if (!handedOff.current) onClose?.();
      }}
    >
      <View className="flex-row items-center justify-between px-4 pb-3">
        <Text className="text-lg font-semibold text-text-primary">
          {t('recipes.addIngredient.title', {
            defaultValue: 'Add ingredient',
          })}
        </Text>
        <TouchableOpacity
          onPress={close}
          className="min-h-11 min-w-11 items-center justify-center"
          accessibilityRole="button"
          accessibilityLabel={t('common.close', { defaultValue: 'Close' })}
        >
          <Icon name="close" size={20} color={textMuted} />
        </TouchableOpacity>
      </View>

      {line ? (
        <Text className="mx-4 mb-2 text-sm text-text-secondary">
          {t('recipes.addIngredient.fromRecipe', {
            defaultValue: 'From the recipe: {{line}}',
            line: line.text,
          })}
        </Text>
      ) : null}

      {selected && serving ? (
        <BottomSheetScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerClassName="px-4 pb-safe-or-6 gap-4"
        >
          <View className="gap-1">
            <Text className="text-base font-semibold text-text-primary">
              {selected.name}
            </Text>
            {selected.brand ? (
              <Text className="text-sm text-text-secondary">
                {selected.brand}
              </Text>
            ) : null}
            <TouchableOpacity
              onPress={() => setSelected(null)}
              accessibilityRole="button"
              className="self-start py-1"
            >
              <Text className="text-sm font-semibold text-accent-primary">
                {t('recipes.addIngredient.change', {
                  defaultValue: 'Choose another food',
                })}
              </Text>
            </TouchableOpacity>
          </View>

          <View className="gap-2">
            <Text className="text-sm font-medium text-text-secondary">
              {t('recipes.addIngredient.portion', {
                defaultValue: 'Portion',
              })}
            </Text>
            {servings.length > 1 ? (
              <View className="flex-row flex-wrap gap-2">
                {servings.map((option, index) => {
                  const active = option === serving;
                  return (
                    <TouchableOpacity
                      key={option.id ?? `default-${index}`}
                      onPress={() => chooseServing(option)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      className={`rounded-full border px-3 py-1.5 ${
                        active
                          ? 'border-accent-primary bg-accent-primary'
                          : 'border-border-subtle'
                      }`}
                    >
                      <Text
                        className={`text-sm ${
                          active ? 'text-white' : 'text-text-primary'
                        }`}
                      >
                        {`${formatServingSizeDisplay(option.serving_size)} ${option.serving_unit}`}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            ) : null}
            <View className="flex-row items-center gap-3">
              <BottomSheetTextInput
                value={amountText}
                onChangeText={setAmountText}
                keyboardType="decimal-pad"
                selectTextOnFocus
                accessibilityLabel={t('recipes.addIngredient.amount', {
                  defaultValue: 'Amount in {{unit}}',
                  unit: serving.serving_unit,
                })}
                className="flex-1 rounded-lg border border-border-subtle bg-raised px-3 py-2.5 text-base text-text-primary"
              />
              <Text className="text-base text-text-secondary">
                {serving.serving_unit}
              </Text>
            </View>
            {preview ? (
              <View className="gap-1">
                <Text className="text-sm text-text-primary">
                  {`${formatCaloriesDisplay(
                    energyFromKcal(preview.calories, energyUnit)
                  )} ${energyLabel}`}
                </Text>
                {macroLine(preview)}
              </View>
            ) : null}
          </View>

          <Button onPress={add} disabled={!validAmount}>
            {t('recipes.addIngredient.addToMeal', {
              defaultValue: 'Add to meal',
            })}
          </Button>
        </BottomSheetScrollView>
      ) : (
        <BottomSheetScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerClassName="px-4 pb-safe-or-6 gap-2"
        >
          <View className="flex-row items-center gap-2">
            <View className="flex-1 flex-row items-center gap-2 rounded-lg border border-border-subtle bg-raised px-3">
              <Icon name="search" size={16} color={textMuted} />
              <BottomSheetTextInput
                value={query}
                onChangeText={setQuery}
                placeholder={t('recipes.addIngredient.searchPlaceholder', {
                  defaultValue: 'Search your foods',
                })}
                accessibilityLabel={t('recipes.addIngredient.search', {
                  defaultValue: 'Search your foods',
                })}
                autoCorrect={false}
                returnKeyType="search"
                className="flex-1 py-2.5 text-base text-text-primary"
              />
            </View>
            <TouchableOpacity
              onPress={() => {
                handedOff.current = true;
                close();
                onScan();
              }}
              accessibilityRole="button"
              accessibilityLabel={t('recipes.addIngredient.scan', {
                defaultValue: 'Scan a barcode',
              })}
              className="min-h-11 min-w-11 items-center justify-center rounded-lg bg-raised"
            >
              <Icon name="scan" size={20} color={accent} />
            </TouchableOpacity>
          </View>

          <View className="flex-row items-center justify-between pt-2">
            <Text className="text-xs font-semibold uppercase text-text-muted">
              {isSearchActive
                ? t('recipes.addIngredient.matching', {
                    defaultValue: 'Matching foods',
                  })
                : t('recipes.addIngredient.recent', {
                    defaultValue: 'Recent foods',
                  })}
            </Text>
            {isSearching ? (
              <ActivityIndicator size="small" color={accent} />
            ) : null}
          </View>

          {foods.map((food) => {
            const variant = food.default_variant;
            return (
              <TouchableOpacity
                key={food.id}
                onPress={() => choose(food)}
                accessibilityRole="button"
                accessibilityLabel={t('recipes.addIngredient.addFood', {
                  defaultValue: 'Add {{name}}',
                  name: food.name,
                })}
                className="flex-row items-center gap-3 rounded-lg bg-raised p-3"
              >
                <View className="flex-1 gap-0.5">
                  <Text
                    className="text-base font-medium text-text-primary"
                    numberOfLines={1}
                  >
                    {food.name}
                  </Text>
                  <Text
                    className="text-xs text-text-secondary"
                    numberOfLines={1}
                  >
                    {[
                      food.brand,
                      `${formatServingSizeDisplay(variant.serving_size)} ${variant.serving_unit}`,
                      `${formatCaloriesDisplay(
                        energyFromKcal(variant.calories, energyUnit)
                      )} ${energyLabel}`,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                  {macroLine(variant)}
                </View>
                <Icon name="add" size={20} color={accent} />
              </TouchableOpacity>
            );
          })}

          {isSearchActive && !isSearching && foods.length === 0 ? (
            <Text className="py-2 text-sm text-text-secondary">
              {t('recipes.addIngredient.noMatches', {
                defaultValue: 'None of your foods match.',
              })}
            </Text>
          ) : null}

          <Button
            variant="secondary"
            className="mt-2"
            onPress={() => {
              handedOff.current = true;
              close();
              onMoreSources(query.trim());
            }}
          >
            {t('recipes.addIngredient.moreSources', {
              defaultValue: 'Search online sources or create a food',
            })}
          </Button>
        </BottomSheetScrollView>
      )}
    </BottomSheetModal>
  );
});

AddIngredientSheet.displayName = 'AddIngredientSheet';

export default AddIngredientSheet;
