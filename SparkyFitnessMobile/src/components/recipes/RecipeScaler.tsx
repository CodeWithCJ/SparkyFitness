import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, TouchableOpacity, View } from 'react-native';
import { useCSSVariable } from 'uniwind';
import {
  RECIPE_SCALE_MAX_SERVINGS,
  RECIPE_SCALE_MIN_SERVINGS,
  scaleRecipeQuantity,
  stepRecipeServings,
} from '@workspace/shared';
import Icon from '../Icon';
import { formatLocalizedNumber } from '../../localization';
import type { MealFood } from '../../types/meals';

interface RecipeScalerProps {
  /** How many servings the saved recipe makes. */
  totalServings: number;
  /** The ingredients as the screen shows them, in whole-recipe amounts. */
  foods: readonly MealFood[];
}

/**
 * Cook for a different number of servings: the ingredient amounts for the
 * chosen yield. Display only; the saved meal and what is logged stay as they
 * are.
 */
export default function RecipeScaler({
  totalServings,
  foods,
}: RecipeScalerProps) {
  const { t } = useTranslation();
  const [accentColor, mutedColor] = useCSSVariable([
    '--color-accent-primary',
    '--color-text-muted',
  ]) as [string, string];
  const savedServings = totalServings > 0 ? totalServings : 1;
  const [servings, setServings] = useState(savedServings);
  const atMin = servings <= RECIPE_SCALE_MIN_SERVINGS;
  const atMax = servings >= RECIPE_SCALE_MAX_SERVINGS;

  if (foods.length === 0) return null;

  return (
    <View className="gap-3">
      <View className="flex-row items-center justify-between">
        <Text className="text-base font-semibold text-text-primary">
          {t('recipes.scaler.title', { defaultValue: 'Cook for' })}
        </Text>
        {servings !== savedServings ? (
          <TouchableOpacity
            className="min-h-11 justify-center"
            onPress={() => setServings(savedServings)}
            accessibilityRole="button"
          >
            <Text className="text-sm font-semibold text-accent-primary">
              {t('common.reset', { defaultValue: 'Reset' })}
            </Text>
          </TouchableOpacity>
        ) : null}
      </View>

      <View className="flex-row items-center justify-between rounded-xl bg-raised p-2">
        <TouchableOpacity
          className="h-11 w-11 items-center justify-center rounded-lg bg-surface"
          disabled={atMin}
          onPress={() => setServings((n) => stepRecipeServings(n, -1))}
          accessibilityRole="button"
          accessibilityLabel={t('recipes.scaler.fewer', {
            defaultValue: 'Fewer servings',
          })}
        >
          <Icon
            name="remove"
            size={18}
            color={atMin ? mutedColor : accentColor}
          />
        </TouchableOpacity>
        <Text
          className="text-lg font-bold text-text-primary"
          accessibilityLiveRegion="polite"
        >
          {t('recipes.scaler.servings', {
            defaultValue: '{{servings}} servings',
            defaultValue_one: '{{servings}} serving',
            count: servings,
            servings: formatLocalizedNumber(servings, {
              maximumFractionDigits: 2,
            }),
          })}
        </Text>
        <TouchableOpacity
          className="h-11 w-11 items-center justify-center rounded-lg bg-surface"
          disabled={atMax}
          onPress={() => setServings((n) => stepRecipeServings(n, 1))}
          accessibilityRole="button"
          accessibilityLabel={t('recipes.scaler.more', {
            defaultValue: 'More servings',
          })}
        >
          <Icon name="add" size={18} color={atMax ? mutedColor : accentColor} />
        </TouchableOpacity>
      </View>

      <View>
        {foods.map((food, index) => {
          const name =
            food.item_type === 'meal'
              ? food.child_meal_name || food.food_name
              : food.food_name || t('common.food', { defaultValue: 'Food' });
          const amount = scaleRecipeQuantity(
            food.quantity,
            savedServings,
            servings
          );
          return (
            <View
              key={food.id ?? `${food.food_id ?? food.child_meal_id}-${index}`}
              className={`flex-row items-center justify-between gap-3 py-2 ${
                index === 0 ? '' : 'border-t border-border-subtle'
              }`}
            >
              <Text
                className="flex-1 text-sm text-text-primary"
                numberOfLines={2}
              >
                {name}
              </Text>
              <Text className="text-sm font-semibold text-text-primary">
                {formatLocalizedNumber(amount, { maximumFractionDigits: 2 })}{' '}
                {food.unit}
              </Text>
            </View>
          );
        })}
      </View>
      <Text className="text-xs text-text-muted">
        {t('recipes.scaler.note', {
          defaultValue:
            'Amounts for cooking only. The saved recipe and its nutrition per serving do not change.',
        })}
      </Text>
    </View>
  );
}
