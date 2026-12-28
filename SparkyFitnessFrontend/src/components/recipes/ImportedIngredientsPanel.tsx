import type React from 'react';
import { useTranslation } from 'react-i18next';
import { Search, X } from 'lucide-react';
import type { ImportedRecipeIngredient } from '@workspace/shared';
import { Button } from '@/components/ui/button';

interface ImportedIngredientsPanelProps {
  ingredients: readonly ImportedRecipeIngredient[];
  onMatch: (ingredient: ImportedRecipeIngredient) => void;
  onSkip: (ingredient: ImportedRecipeIngredient) => void;
}

/**
 * The imported recipe's ingredient lines still to match to a food. Each one
 * opens food search with its name; the food is added with the line's amount.
 * A line that needs no food (water, salt to taste) can be skipped.
 */
export const ImportedIngredientsPanel: React.FC<
  ImportedIngredientsPanelProps
> = ({ ingredients, onMatch, onSkip }) => {
  const { t } = useTranslation();
  if (ingredients.length === 0) return null;
  return (
    <div className="space-y-2 rounded-md border border-dashed p-3">
      <div>
        <h3 className="font-semibold">
          {t('recipes.import.matchTitle', {
            count: ingredients.length,
            defaultValue: `Ingredients to match (${ingredients.length})`,
          })}
        </h3>
        <p className="text-sm text-muted-foreground">
          {t(
            'recipes.import.matchDescription',
            'Find the food for each line from the recipe. Nutrition comes from the foods you choose; lines you skip are not counted.'
          )}
        </p>
      </div>
      <ul className="divide-y">
        {ingredients.map((ingredient, index) => (
          <li
            key={`${ingredient.text}-${index}`}
            className="flex items-center justify-between gap-2 py-2"
          >
            <span className="text-sm">{ingredient.text}</span>
            <div className="flex flex-shrink-0 gap-1">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onMatch(ingredient)}
              >
                <Search className="mr-1 h-3.5 w-3.5" />
                {t('recipes.import.findFood', 'Find food')}
              </Button>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="h-8 w-8"
                onClick={() => onSkip(ingredient)}
                aria-label={t('recipes.import.skipLine', {
                  line: ingredient.text,
                  defaultValue: `Skip ${ingredient.text}`,
                })}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
};
