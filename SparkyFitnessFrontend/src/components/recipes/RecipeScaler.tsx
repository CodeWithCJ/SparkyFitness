import type React from 'react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Minus, Plus } from 'lucide-react';
import {
  RECIPE_SCALE_MAX_SERVINGS,
  RECIPE_SCALE_MIN_SERVINGS,
  scaleRecipeQuantity,
  stepRecipeServings,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import type { MealFood } from '@/types/meal';

interface RecipeScalerProps {
  /** How many servings the saved recipe makes. */
  totalServings: number;
  /** The ingredients in whole-recipe amounts. */
  foods: readonly MealFood[];
}

/**
 * Cook for a different number of servings: the ingredient amounts for the
 * chosen yield. Display only; the saved meal and what is logged stay as they
 * are.
 */
export const RecipeScaler: React.FC<RecipeScalerProps> = ({
  totalServings,
  foods,
}) => {
  const { t, i18n } = useTranslation();
  const savedServings = totalServings > 0 ? totalServings : 1;
  const [servings, setServings] = useState(savedServings);
  const format = (value: number) =>
    new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 2 }).format(
      value
    );

  if (foods.length === 0) return null;

  return (
    <div className="space-y-2 rounded-md border p-3">
      <div className="flex items-center justify-between gap-2">
        <h4 className="font-semibold">
          {t('recipes.scaler.title', 'Cook for')}
        </h4>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-8 w-8"
            disabled={servings <= RECIPE_SCALE_MIN_SERVINGS}
            onClick={() => setServings((n) => stepRecipeServings(n, -1))}
            aria-label={t('recipes.scaler.fewer', 'Fewer servings')}
          >
            <Minus className="h-4 w-4" />
          </Button>
          <span
            className="min-w-[6rem] text-center text-sm font-semibold"
            aria-live="polite"
          >
            {t('recipes.scaler.servings', {
              count: servings,
              servings: format(servings),
              defaultValue: `${format(servings)} servings`,
            })}
          </span>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-8 w-8"
            disabled={servings >= RECIPE_SCALE_MAX_SERVINGS}
            onClick={() => setServings((n) => stepRecipeServings(n, 1))}
            aria-label={t('recipes.scaler.more', 'More servings')}
          >
            <Plus className="h-4 w-4" />
          </Button>
          {servings !== savedServings ? (
            <Button
              type="button"
              variant="link"
              size="sm"
              onClick={() => setServings(savedServings)}
            >
              {t('recipes.scaler.reset', 'Reset')}
            </Button>
          ) : null}
        </div>
      </div>
      <ul className="divide-y text-sm">
        {foods.map((food, index) => (
          <li
            key={food.id ?? `${food.food_id ?? food.child_meal_id}-${index}`}
            className="flex justify-between gap-3 py-1.5"
          >
            <span>
              {food.item_type === 'meal'
                ? food.child_meal_name || food.food_name
                : food.food_name}
            </span>
            <span className="font-medium">
              {format(
                scaleRecipeQuantity(food.quantity, savedServings, servings)
              )}{' '}
              {food.unit}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        {t(
          'recipes.scaler.note',
          'Amounts for cooking only. The saved recipe and its nutrition per serving do not change.'
        )}
      </p>
    </div>
  );
};
