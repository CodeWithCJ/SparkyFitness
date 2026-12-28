import type React from 'react';
import { useTranslation } from 'react-i18next';
import { ShoppingCart } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useShoppingListMutations } from '@/hooks/Foods/useShoppingList';

/** Adds a saved meal's ingredients, at its own yield, to the shopping list. */
export const AddMealToShoppingListButton: React.FC<{ mealId: string }> = ({
  mealId,
}) => {
  const { t } = useTranslation();
  const { addMeal } = useShoppingListMutations();
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={addMeal.isPending}
      onClick={() => addMeal.mutate({ meal_id: mealId })}
    >
      <ShoppingCart className="mr-2 h-4 w-4" aria-hidden="true" />
      {t('shoppingList.addRecipe', 'Add ingredients to shopping list')}
    </Button>
  );
};
