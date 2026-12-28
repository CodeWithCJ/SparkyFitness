import { useTranslation } from 'react-i18next';
import type { NutriScoreCategory } from '@workspace/shared';

export function useNutriScoreCategoryLabels(): Record<
  NutriScoreCategory,
  string
> {
  const { t } = useTranslation();
  return {
    general: t('customFoodForm.nutriScoreCategoryGeneral', 'General'),
    beverage: t('customFoodForm.nutriScoreCategoryBeverage', 'Beverage'),
    fat_oil_nut: t(
      'customFoodForm.nutriScoreCategoryFatOilNut',
      'Fat, oil & nut'
    ),
    cheese: t('customFoodForm.nutriScoreCategoryCheese', 'Cheese'),
    red_meat: t('customFoodForm.nutriScoreCategoryRedMeat', 'Red meat'),
  };
}
