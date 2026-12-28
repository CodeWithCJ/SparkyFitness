import type { TFunction } from 'i18next';
import {
  FOOD_UNIT_NAME_MAX,
  type FoodUnitNameProblem,
} from '@workspace/shared';

/** Why a typed unit name cannot be saved, or null while the field is empty. */
export function foodUnitNameError(
  reason: FoodUnitNameProblem,
  t: TFunction
): string | null {
  switch (reason) {
    case 'long':
      return t('customFoodForm.portionErrors.long', {
        max: FOOD_UNIT_NAME_MAX,
        defaultValue: `Use ${FOOD_UNIT_NAME_MAX} characters or fewer.`,
      });
    case 'duplicate':
      return t(
        'customFoodForm.portionErrors.duplicate',
        'This food already has that unit.'
      );
    case 'chars':
      return t('customFoodForm.portionErrors.chars', "Don't use parentheses.");
    case 'empty':
      return null;
  }
}
