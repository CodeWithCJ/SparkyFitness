import { useState, useCallback } from 'react';
import { useOnChange } from '@/hooks/useOnChange';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NumericInput } from '@/components/NumericInput';
import { Label } from '@/components/ui/label';
import { toDisplayCarbs } from '@workspace/shared';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useFoodLoggingPreferences } from '@/hooks/Settings/useFoodLoggingPreferences';
import { debug, info, warn } from '@/utils/logging';
import type { Meal } from '@/types/meal';

import { useTranslation } from 'react-i18next';
interface MealUnitSelectorProps {
  meal: Meal;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (meal: Meal, quantity: number, unit: string) => void;
  initialQuantity?: number;
  initialUnit?: string;
  title?: string;
  description?: string;
  confirmLabel?: string;
}

const MealUnitSelector = ({
  meal,
  open,
  onOpenChange,
  onSelect,
  initialQuantity,
  initialUnit,
  title,
  description,
  confirmLabel,
}: MealUnitSelectorProps) => {
  const { t } = useTranslation();
  const { loggingLevel, energyUnit, convertEnergy } = usePreferences();
  const { carbDisplayBasis } = useFoodLoggingPreferences();
  debug(loggingLevel, 'MealUnitSelector component rendered.', { meal, open });

  const getEnergyUnitString = (unit: 'kcal' | 'kJ'): string => {
    return unit === 'kcal' ? 'kcal' : 'kJ';
  };

  // Default the prefilled quantity to one serving's worth (meal.serving_size),
  // matching MealBuilder. For an 8-serving meal this prefills 1.
  const [quantity, setQuantity] = useState(
    initialQuantity ?? meal?.serving_size ?? 1.0
  );
  const unit = initialUnit || meal?.serving_unit || 'serving';

  // The amount starts over each time the dialog opens, not when it submits,
  // so a caller whose write fails keeps what was typed for the retry.
  useOnChange([open], () => {
    if (open) setQuantity(initialQuantity ?? meal?.serving_size ?? 1.0);
  });

  const handleSubmit = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    debug(loggingLevel, 'Handling meal unit selector submit.');

    info(loggingLevel, 'Submitting meal selection:', {
      meal,
      quantity,
      unit,
    });

    onSelect(meal, quantity, unit);
    onOpenChange(false);
  };

  const calculateNutrition = () => {
    debug(loggingLevel, 'Calculating meal nutrition preview.');
    if (!meal || !meal.foods || meal.foods.length === 0) {
      warn(loggingLevel, 'calculateNutrition called with no meal foods.');
      return null;
    }

    // Calculate total nutrition for the meal based on its component foods
    let totalCalories = 0;
    let totalProtein = 0;
    let totalCarbs = 0;
    let totalFat = 0;

    meal.foods.forEach((foodItem) => {
      const scale = foodItem.quantity / (foodItem.serving_size || 1);
      totalCalories += (foodItem.calories || 0) * scale;
      totalProtein += (foodItem.protein || 0) * scale;
      totalCarbs +=
        toDisplayCarbs(
          foodItem.carbs,
          foodItem.dietary_fiber,
          carbDisplayBasis
        ) * scale;
      totalFat += (foodItem.fat || 0) * scale;
    });

    // Uniform multiplier: quantity / (serving_size × total_servings).
    // For pre-migration data where total_servings defaults to 1, this collapses
    // to quantity/serving_size — matches today's non-serving behavior.
    const mealServingSize = meal.serving_size || 1.0;
    const mealTotalServings = meal.total_servings || 1;
    const denominator = mealServingSize * mealTotalServings;
    const multiplier = denominator > 0 ? quantity / denominator : 1;

    const result = {
      calories: totalCalories * multiplier,
      protein: totalProtein * multiplier,
      carbs: totalCarbs * multiplier,
      fat: totalFat * multiplier,
    };

    debug(loggingLevel, 'Calculated meal nutrition result:', result);
    return result;
  };

  const nutrition = calculateNutrition();

  const focusAndSelect = useCallback((e: HTMLInputElement) => {
    if (e) {
      e.focus();
      e.select();
    }
  }, []);

  // Get display unit (prefer meal's serving_unit, fallback to 'serving')
  const displayUnit = meal?.serving_unit || 'serving';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {title ??
              (initialQuantity
                ? t('foods.mealUnitSelector.editMeal', 'Edit {{name}}', {
                    name: meal?.name,
                  })
                : t(
                    'foods.mealUnitSelector.addMealToPlan',
                    'Add {{name}} to Meal Plan',
                    { name: meal?.name }
                  ))}
          </DialogTitle>
          <DialogDescription>
            {description ??
              (initialQuantity
                ? t(
                    'foods.mealUnitSelector.editQuantityFor',
                    'Edit the quantity for {{name}}.',
                    { name: meal?.name }
                  )
                : t(
                    'foods.mealUnitSelector.selectTheQuantityForThis',
                    'Select the quantity for this meal in your meal plan.'
                  ))}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit}>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label htmlFor="quantity">
                  {t('foods.mealUnitSelector.quantity', 'Quantity')}
                </Label>
                <NumericInput
                  id="quantity"
                  allowExpressions
                  decimals={3}
                  required
                  step="any"
                  min="0.01"
                  value={quantity}
                  ref={focusAndSelect}
                  onValueChange={(value) => {
                    const newQuantity = value ?? 0;
                    debug(loggingLevel, 'Meal quantity changed:', newQuantity);
                    setQuantity(newQuantity);
                  }}
                />
              </div>
              <div>
                <Label htmlFor="unit">
                  {t('foods.mealUnitSelector.unit', 'Unit')}
                </Label>
                <Input
                  id="unit"
                  type="text"
                  value={displayUnit}
                  disabled
                  className="bg-muted"
                />
              </div>
            </div>

            {nutrition && (
              <div className="bg-muted p-3 rounded-lg">
                <h4 className="font-medium mb-2">
                  {t(
                    'foods.mealUnitSelector.nutritionFor',
                    'Nutrition for {{quantity}} {{displayUnit}}:',
                    { quantity, displayUnit }
                  )}
                </h4>
                <div className="grid grid-cols-2 gap-2 text-sm">
                  <div>
                    {Math.round(
                      convertEnergy(nutrition.calories, 'kcal', energyUnit)
                    )}{' '}
                    {getEnergyUnitString(energyUnit)}
                  </div>
                  <div>
                    {t(
                      'foods.mealUnitSelector.gProtein2',
                      '{{protein}}g protein',
                      { protein: nutrition.protein.toFixed(1) }
                    )}
                  </div>
                  <div>
                    {t('foods.mealUnitSelector.gCarbs2', '{{carbs}}g carbs', {
                      carbs: nutrition.carbs.toFixed(1),
                    })}
                  </div>
                  <div>
                    {t('foods.mealUnitSelector.gFat2', '{{fat}}g fat', {
                      fat: nutrition.fat.toFixed(1),
                    })}
                  </div>
                </div>
              </div>
            )}

            <div className="flex justify-end space-x-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
              >
                {t('common.cancel', 'Cancel')}
              </Button>
              <Button type="submit">
                {confirmLabel ??
                  (initialQuantity
                    ? t('foods.mealUnitSelector.updateMeal', 'Update Meal')
                    : t(
                        'foods.mealUnitSelector.addToMealPlan',
                        'Add to Meal Plan'
                      ))}
              </Button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export default MealUnitSelector;
