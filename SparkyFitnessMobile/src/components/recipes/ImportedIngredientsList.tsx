import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import type { ImportedRecipeIngredient } from '@workspace/shared';
import Button from '../ui/Button';
import Icon from '../Icon';

interface ImportedIngredientsListProps {
  ingredients: readonly ImportedRecipeIngredient[];
  onMatch: (index: number) => void;
  onSkip: (index: number) => void;
}

/**
 * The imported recipe's ingredient lines still to match to a food. Each one
 * opens food search with its name; a line that needs no food (water, salt to
 * taste) can be skipped. Nutrition comes only from the foods chosen.
 */
export default function ImportedIngredientsList({
  ingredients,
  onMatch,
  onSkip,
}: ImportedIngredientsListProps) {
  const { t } = useTranslation();
  const [textMuted] = useCSSVariable(['--color-text-muted']) as [string];
  if (ingredients.length === 0) return null;
  return (
    <View className="gap-2 rounded-lg border border-dashed border-border-subtle p-4">
      <Text className="text-base font-semibold text-text-primary">
        {t('recipes.import.matchTitle', {
          count: ingredients.length,
          defaultValue: 'Ingredients to match ({{count}})',
        })}
      </Text>
      <Text className="text-sm text-text-secondary">
        {t('recipes.import.matchDescription', {
          defaultValue:
            'Find the food for each line from the recipe. Nutrition comes from the foods you choose; lines you skip are not counted.',
        })}
      </Text>
      {ingredients.map((ingredient, index) => (
        <View
          key={`${ingredient.text}-${index}`}
          className="flex-row items-center gap-2 py-1"
        >
          <Text className="flex-1 text-sm text-text-primary">
            {ingredient.text}
          </Text>
          <Button
            variant="secondary"
            className="px-3 py-1.5"
            onPress={() => onMatch(index)}
            accessibilityLabel={t('recipes.import.findFoodFor', {
              line: ingredient.text,
              defaultValue: 'Find food for {{line}}',
            })}
          >
            {t('recipes.import.findFood', { defaultValue: 'Find food' })}
          </Button>
          <Button
            variant="ghost"
            className="min-h-11 min-w-11 items-center justify-center px-2"
            onPress={() => onSkip(index)}
            accessibilityLabel={t('recipes.import.skipLine', {
              line: ingredient.text,
              defaultValue: 'Skip {{line}}',
            })}
          >
            <Icon name="close" size={18} color={textMuted} />
          </Button>
        </View>
      ))}
    </View>
  );
}
