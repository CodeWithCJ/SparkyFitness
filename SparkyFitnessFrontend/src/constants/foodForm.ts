import { NumericFoodVariantKeys } from '@/types/food';

import i18n from 'i18next';
export const nutrientFields: NumericFoodVariantKeys[] = [
  'calories',
  'protein',
  'carbs',
  'fat',
  'saturated_fat',
  'polyunsaturated_fat',
  'monounsaturated_fat',
  'trans_fat',
  'cholesterol',
  'sodium',
  'potassium',
  'dietary_fiber',
  'sugars',
  'vitamin_a',
  'vitamin_c',
  'calcium',
  'iron',
  'caffeine_mg',
  'water_ml',
  'alcohol_g',
  'added_sugars',
  'abv_percent',
];

// Unit groups mirror the lookup tables in servingSizeConversions.ts so that
// compatible-unit detection is consistent in both directions.
export const UNIT_GROUPS = [
  {
    get label() {
      return i18n.t('common.weight', 'Weight');
    },
    units: ['g', 'kg', 'mg', 'oz', 'lb'],
  },
  {
    get label() {
      return i18n.t('foodForm.volume', 'Volume');
    },
    units: ['ml', 'l', 'cup', 'tbsp', 'tsp', 'fl oz'],
  },
  {
    get label() {
      return i18n.t('foodForm.quantity', 'Quantity');
    },
    units: [
      'piece',
      'slice',
      'serving',
      'portion',
      'can',
      'bottle',
      'packet',
      'bag',
      'bowl',
      'plate',
      'handful',
      'scoop',
      'bar',
      'stick',
      'whole',
    ],
  },
];
