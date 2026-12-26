import React from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  formatMealWeightInput,
  isSameMealWeightInput,
  roundMealWeightForDisplay,
  type MealWeightUnit,
  type ResolvedMealBatchWeight,
} from '@workspace/shared';
import FormInput from './FormInput';
import { formatLocalizedNumber } from '../localization';
import { DECIMAL_INPUT_REGEX, parseDecimalInput } from '../utils/numericInput';

interface MealBatchWeightSectionProps {
  unit: MealWeightUnit;
  batchWeightText: string;
  resolved: ResolvedMealBatchWeight;
  onChangeBatchWeight: (
    text: string,
    source: 'template' | 'ingredients' | 'custom'
  ) => void;
}

const MealBatchWeightSection: React.FC<MealBatchWeightSectionProps> = ({
  unit,
  batchWeightText,
  resolved,
  onChangeBatchWeight,
}) => {
  const { t } = useTranslation();
  const currentValue = parseDecimalInput(batchWeightText);

  const handleTextChange = (text: string) => {
    if (text === '' || DECIMAL_INPUT_REGEX.test(text)) {
      onChangeBatchWeight(text, 'custom');
    }
  };

  const showTemplateChip =
    resolved.templateWeightInUnit !== null &&
    !isSameMealWeightInput(currentValue, resolved.templateWeightInUnit);
  const showIngredientsChip =
    resolved.ingredientsWeightInUnit !== null &&
    !isSameMealWeightInput(currentValue, resolved.ingredientsWeightInUnit);

  return (
    <View className="mt-3 gap-2">
      <View className="gap-1.5">
        <Text className="text-text-secondary text-sm font-medium">
          {t('mealWeight.totalDishWeight', {
            unit,
            defaultValue: 'Total dish weight ({{unit}})',
          })}
        </Text>
        <FormInput
          value={batchWeightText}
          onChangeText={handleTextChange}
          placeholder={t('mealWeight.totalDishWeightPlaceholder', {
            defaultValue: 'Enter total weight',
          })}
          accessibilityLabel={t('mealWeight.totalDishWeight', {
            unit,
            defaultValue: 'Total dish weight ({{unit}})',
          })}
          keyboardType="decimal-pad"
          returnKeyType="done"
        />
      </View>

      {showTemplateChip || showIngredientsChip ? (
        <View className="flex-row flex-wrap gap-2">
          {showTemplateChip && resolved.templateWeightInUnit !== null ? (
            <TouchableOpacity
              activeOpacity={0.7}
              accessibilityRole="button"
              onPress={() =>
                onChangeBatchWeight(
                  formatMealWeightInput(resolved.templateWeightInUnit!),
                  'template'
                )
              }
              className="bg-raised border border-border-subtle rounded-full px-3 py-1.5"
            >
              <Text className="text-text-primary text-xs font-medium">
                {t('mealWeight.useRecipeWeight', {
                  weight: formatLocalizedNumber(
                    roundMealWeightForDisplay(
                      resolved.templateWeightInUnit,
                      unit
                    )
                  ),
                  unit,
                  defaultValue: 'Use recipe weight ({{weight}} {{unit}})',
                })}
              </Text>
            </TouchableOpacity>
          ) : null}

          {showIngredientsChip && resolved.ingredientsWeightInUnit !== null ? (
            <TouchableOpacity
              activeOpacity={0.7}
              accessibilityRole="button"
              onPress={() =>
                onChangeBatchWeight(
                  formatMealWeightInput(resolved.ingredientsWeightInUnit!),
                  'ingredients'
                )
              }
              className="bg-raised border border-border-subtle rounded-full px-3 py-1.5"
            >
              <Text className="text-text-primary text-xs font-medium">
                {t('mealWeight.useIngredientSum', {
                  weight: formatLocalizedNumber(
                    roundMealWeightForDisplay(
                      resolved.ingredientsWeightInUnit,
                      unit
                    )
                  ),
                  unit,
                  defaultValue: 'Use ingredient sum ({{weight}} {{unit}})',
                })}
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : null}
    </View>
  );
};

export default MealBatchWeightSection;
