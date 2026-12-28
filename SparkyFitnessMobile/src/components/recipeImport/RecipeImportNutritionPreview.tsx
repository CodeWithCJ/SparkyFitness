import { Text, View } from 'react-native';
import { useQueries } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  getConversionFactor,
  recipeImportNutritionGaps,
  type RecipeImportMapping,
} from '@workspace/shared';
import { fetchRecipeFood } from '../../services/api/recipeImportApi';
import { fetchFoodVariants } from '../../services/api/foodsApi';
import { useEnergyUnit } from '../../hooks/useEnergyUnit';
import { energyUnitLabel, formatEnergyNumber } from '../../utils/energyUnit';
import { formatLocalizedNumber } from '../../localization';

const MACRO_COLORS = {
  protein: '#2563eb',
  carbs: '#ea580c',
  fat: '#ca8a04',
} as const;

const macroDecimal = (value: number) =>
  formatLocalizedNumber(value, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });

export default function RecipeImportNutritionPreview({
  mappings,
  ingredientCount,
  scope,
  servings,
}: {
  mappings: RecipeImportMapping[];
  ingredientCount: number;
  scope: string;
  servings?: number;
}) {
  const { t } = useTranslation();
  const energyUnit = useEnergyUnit();

  const queries = useQueries({
    queries: mappings.map((mapping) => ({
      queryKey: [
        'foods',
        'recipeImportFood',
        scope,
        mapping.foodId,
        mapping.variantId,
      ],
      queryFn: async () => {
        const [item, variants] = await Promise.all([
          fetchRecipeFood(mapping.foodId),
          fetchFoodVariants(mapping.foodId),
        ]);
        return {
          item,
          variant: variants.find((value) => value.id === mapping.variantId),
        };
      },
      enabled: Boolean(scope && mapping.foodId && mapping.variantId),
      retry: false,
    })),
  });

  if (mappings.length === 0) return null;

  const totals = { calories: 0, protein: 0, carbs: 0, fat: 0 };
  let complete = mappings.length === ingredientCount && ingredientCount > 0;

  if (complete) {
    for (let i = 0; i < mappings.length; i++) {
      const mapping = mappings[i];
      const variant = queries[i]?.data?.variant;
      if (!mapping || !variant) {
        complete = false;
        break;
      }
      const { missingCore } = recipeImportNutritionGaps(variant, []);
      const factor = getConversionFactor(variant.serving_unit, mapping.unit);
      if (
        missingCore ||
        factor === null ||
        !(variant.serving_size > 0) ||
        !Number.isFinite(variant.serving_size)
      ) {
        complete = false;
        break;
      }
      const scale = (mapping.quantity * factor) / variant.serving_size;
      totals.calories += (variant.calories ?? 0) * scale;
      totals.protein += (variant.protein ?? 0) * scale;
      totals.carbs += (variant.carbs ?? 0) * scale;
      totals.fat += (variant.fat ?? 0) * scale;
    }
  }

  const unitLabel = energyUnitLabel(energyUnit, t);
  const hasServings =
    typeof servings === 'number' && Number.isFinite(servings) && servings > 0;

  const renderMacroRow = (divisor: number, verbose = false) => (
    <Text className="text-sm font-semibold text-text-primary">
      {`${formatEnergyNumber(totals.calories / divisor, energyUnit)} ${unitLabel}`}
      {' · '}
      <Text style={{ color: MACRO_COLORS.protein }}>
        {verbose
          ? t('recipeImport.macroProteinVerbose', {
              defaultValue: '{{value}} g protein',
              value: macroDecimal(totals.protein / divisor),
            })
          : t('recipeImport.macroProteinShort', {
              defaultValue: 'P {{value}} g',
              value: macroDecimal(totals.protein / divisor),
            })}
      </Text>
      {' · '}
      <Text style={{ color: MACRO_COLORS.carbs }}>
        {verbose
          ? t('recipeImport.macroCarbsVerbose', {
              defaultValue: '{{value}} g carbs',
              value: macroDecimal(totals.carbs / divisor),
            })
          : t('recipeImport.macroCarbsShort', {
              defaultValue: 'C {{value}} g',
              value: macroDecimal(totals.carbs / divisor),
            })}
      </Text>
      {' · '}
      <Text style={{ color: MACRO_COLORS.fat }}>
        {verbose
          ? t('recipeImport.macroFatVerbose', {
              defaultValue: '{{value}} g fat',
              value: macroDecimal(totals.fat / divisor),
            })
          : t('recipeImport.macroFatShort', {
              defaultValue: 'F {{value}} g',
              value: macroDecimal(totals.fat / divisor),
            })}
      </Text>
    </Text>
  );

  return (
    <View className="rounded-xl border border-border-subtle bg-surface-card p-3.5 gap-2">
      {complete ? (
        <>
          <View className="gap-0.5">
            <Text className="text-xs font-medium text-text-secondary">
              {t('recipeImport.nutritionSummary', {
                defaultValue: 'Whole-recipe nutrition preview',
              })}
            </Text>
            {renderMacroRow(1)}
          </View>
          {hasServings && (
            <View className="gap-0.5 pt-1 border-t border-border-subtle">
              <Text className="text-xs font-medium text-text-secondary">
                {t('recipeImport.perServingPreview', {
                  defaultValue: 'Per serving',
                })}
              </Text>
              {renderMacroRow(servings, true)}
            </View>
          )}
        </>
      ) : (
        <View className="gap-1">
          <Text className="text-xs font-medium text-text-secondary">
            {t('recipeImport.nutritionSummary', {
              defaultValue: 'Whole-recipe nutrition preview',
            })}
          </Text>
          <Text className="text-xs text-text-secondary">
            {t('recipeImport.nutritionPending', {
              defaultValue:
                'Confirm all ingredients with complete nutrition and compatible units to preview recipe totals. Unknown values are not counted as zero.',
            })}
          </Text>
        </View>
      )}
    </View>
  );
}
