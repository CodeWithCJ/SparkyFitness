import type { TFunction } from 'i18next';
import { mealTypeLabels } from '@workspace/shared';
import type { MealTypeDefinition } from '@/types/diary';

export function getMealTypeLabels(types: MealTypeDefinition[], t: TFunction) {
  return mealTypeLabels(
    types,
    (type) => {
      if (type.user_id != null) return type.name;
      switch (type.name.toLowerCase()) {
        case 'breakfast':
          return t('common.breakfast', 'Breakfast');
        case 'lunch':
          return t('common.lunch', 'Lunch');
        case 'dinner':
          return t('common.dinner', 'Dinner');
        case 'snacks':
          return t('common.snacks', 'Snacks');
        default:
          return type.name;
      }
    },
    (name, type) =>
      type.user_id != null
        ? t('mealTypes.customLabel', {
            name,
            defaultValue: '{{name}} (Custom)',
          })
        : t('mealTypes.defaultLabel', {
            name,
            defaultValue: '{{name}} (Default)',
          })
  );
}
