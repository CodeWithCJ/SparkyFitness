import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import { energyFromKcal, macroEnergyShares } from '@workspace/shared';
import { useEnergyUnit } from '../../hooks/useEnergyUnit';
import { energyUnitLabel } from '../../utils/energyUnit';
import {
  formatCaloriesDisplay,
  formatMacroDisplay,
} from '../../utils/foodDetails';
import { formatLocalizedNumber } from '../../localization';

interface MealNutritionCardProps {
  /** Totals for the whole meal, in kcal and grams. */
  totals: { calories: number; protein: number; carbs: number; fat: number };
  /** How many servings the meal makes; per serving is shown above 1. */
  servings: number;
}

/**
 * The meal's energy per serving (or in all, for one serving) and a bar per
 * macro showing its grams and its share of the energy, as the meal stands.
 */
export default function MealNutritionCard({
  totals,
  servings,
}: MealNutritionCardProps) {
  const { t } = useTranslation();
  const energyUnit = useEnergyUnit();
  const [proteinColor, carbsColor, fatColor, track] = useCSSVariable([
    '--color-macro-protein',
    '--color-macro-carbs',
    '--color-macro-fat',
    '--color-raised',
  ]) as [string, string, string, string];
  const perServing = servings > 1;
  const divisor = perServing ? servings : 1;
  const shown = {
    calories: totals.calories / divisor,
    protein: totals.protein / divisor,
    carbs: totals.carbs / divisor,
    fat: totals.fat / divisor,
  };
  const shares = macroEnergyShares(totals);
  const unit = energyUnitLabel(energyUnit, t);
  const rows = [
    {
      key: 'protein',
      label: t('mealBuilder.nutrition.protein', { defaultValue: 'Protein' }),
      grams: shown.protein,
      share: shares?.protein ?? 0,
      color: proteinColor,
    },
    {
      key: 'carbs',
      label: t('mealBuilder.nutrition.carbs', { defaultValue: 'Carbs' }),
      grams: shown.carbs,
      share: shares?.carbs ?? 0,
      color: carbsColor,
    },
    {
      key: 'fat',
      label: t('mealBuilder.nutrition.fat', { defaultValue: 'Fat' }),
      grams: shown.fat,
      share: shares?.fat ?? 0,
      color: fatColor,
    },
  ];

  return (
    <View className="bg-surface rounded-xl p-4 gap-4 shadow-sm">
      <View className="flex-row items-start justify-between gap-3">
        <View className="flex-1 gap-1">
          <Text className="text-xs font-semibold uppercase text-text-muted">
            {perServing
              ? t('mealBuilder.nutrition.perServing', {
                  defaultValue: 'Per serving',
                })
              : t('mealBuilder.nutrition.wholeMeal', {
                  defaultValue: 'Whole meal',
                })}
          </Text>
          <Text className="text-3xl font-bold text-accent-primary">
            {formatCaloriesDisplay(energyFromKcal(shown.calories, energyUnit))}
            <Text className="font-semibold" style={{ fontSize: 18 }}>
              {' '}
              {unit}
            </Text>
          </Text>
        </View>
        {perServing ? (
          <View className="rounded-lg bg-raised px-3 py-2 items-end">
            <Text className="text-xs font-semibold uppercase text-text-muted">
              {t('mealBuilder.nutrition.total', { defaultValue: 'Total' })}
            </Text>
            <Text className="text-base font-semibold text-text-primary">
              {`${formatCaloriesDisplay(
                energyFromKcal(totals.calories, energyUnit)
              )} ${unit}`}
            </Text>
          </View>
        ) : null}
      </View>
      <View className="gap-3">
        {rows.map((row) => (
          <View key={row.key} className="gap-1.5">
            <View className="flex-row items-center justify-between">
              <View className="flex-row items-center gap-2">
                <View
                  style={{
                    width: 10,
                    height: 10,
                    borderRadius: 5,
                    backgroundColor: row.color,
                  }}
                />
                <Text className="text-base text-text-primary">{row.label}</Text>
              </View>
              <Text className="text-base font-semibold text-text-primary">
                {t('mealBuilder.nutrition.grams', {
                  defaultValue: '{{value}} g',
                  value: formatMacroDisplay(row.grams),
                })}
                <Text className="text-sm font-normal text-text-muted">
                  {' '}
                  {t('mealBuilder.nutrition.share', {
                    defaultValue: '({{percent}})',
                    percent: formatLocalizedNumber(row.share, {
                      style: 'percent',
                      maximumFractionDigits: 0,
                    }),
                  })}
                </Text>
              </Text>
            </View>
            <View
              className="h-2 overflow-hidden rounded-full"
              style={{ backgroundColor: track }}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              <View
                className="h-2 rounded-full"
                style={{
                  width: `${Math.round(row.share * 100)}%`,
                  backgroundColor: row.color,
                }}
              />
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}
