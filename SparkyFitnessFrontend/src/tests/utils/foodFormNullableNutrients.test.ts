import type { FoodVariant } from '@/types/food';
import {
  foodVariantToFormVariant,
  formVariantToFoodVariant,
} from '@/utils/foodForm';

const baseVariant: FoodVariant = {
  serving_size: 100,
  serving_unit: 'g',
  calories: 100,
  protein: 0,
  carbs: 0,
  fat: 0,
};

// Blank means unknown for these, so a food missing one gets no Nutri-Score.
const NULLABLE_FIELDS = [
  'added_sugars',
  'saturated_fat',
  'sodium',
  'sugars',
] as const;

describe.each(NULLABLE_FIELDS)('%s unknown vs zero in the food form', (key) => {
  it('keeps NULL as blank in the form and back as null', () => {
    const form = foodVariantToFormVariant({ ...baseVariant, [key]: null });
    expect(form[key]).toBeUndefined();
    expect(formVariantToFoodVariant(form)[key]).toBeNull();
  });

  it('saves an empty field as null, not 0', () => {
    const form = foodVariantToFormVariant(baseVariant);
    expect(
      formVariantToFoodVariant({ ...form, [key]: undefined })[key]
    ).toBeNull();
  });

  it('keeps an explicit 0 as 0', () => {
    const form = foodVariantToFormVariant({ ...baseVariant, [key]: 0 });
    expect(form[key]).toBe(0);
    expect(formVariantToFoodVariant(form)[key]).toBe(0);
  });
});
