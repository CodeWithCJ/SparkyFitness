import type { TFunction } from 'i18next';
import { formatLocalizedNumber } from '../localization';

/**
 * A nutrient amount as text. Whole numbers are precise enough for large
 * amounts, but a small one (3.4 g of salt, 0.6 mg of iron) keeps a decimal so
 * it does not round away to nothing.
 */
export function formatNutrientAmount(value: number): string {
  const size = Math.abs(value);
  return formatLocalizedNumber(value, {
    maximumFractionDigits: size >= 10 ? 0 : size >= 0.1 ? 1 : 2,
  });
}

export function formatNutrientGoalProgress(
  t: TFunction,
  consumed: number,
  goal: number,
  unit: string
): string {
  const diff = goal - consumed;
  const amount = {
    value: formatNutrientAmount(Math.abs(diff)),
    unit,
  };
  const remaining =
    diff > 0
      ? t('dailyNutritionDetails.left', {
          ...amount,
          defaultValue: '{{value}}{{unit}} left',
        })
      : diff < 0
        ? t('dailyNutritionDetails.over', {
            ...amount,
            defaultValue: '{{value}}{{unit}} over',
          })
        : t('dailyNutritionDetails.met', { defaultValue: 'met' });

  return t('dailyNutritionDetails.percentRemaining', {
    defaultValue: '{{percent}}% · {{remaining}}',
    percent: formatLocalizedNumber(Math.round((consumed / goal) * 100)),
    remaining,
  });
}

/** Translate application-owned nutrient identifiers; custom nutrient names remain literal. */
export function localizeNutrientKey(t: TFunction, key: string): string {
  switch (key) {
    case 'calories':
      return t('nutrients.calories', { defaultValue: 'Calories' });
    case 'protein':
      return t('nutrients.protein', { defaultValue: 'Protein' });
    case 'carbs':
      return t('nutrients.carbs', { defaultValue: 'Carbs' });
    case 'fat':
      return t('nutrients.fat', { defaultValue: 'Fat' });
    case 'fiber':
      return t('nutrients.fiber', { defaultValue: 'Fiber' });
    case 'saturatedFat':
      return t('nutrients.saturatedFatShort', { defaultValue: 'Sat. Fat' });
    case 'polyunsaturatedFat':
      return t('nutrients.polyunsaturatedFatShort', {
        defaultValue: 'Poly. Fat',
      });
    case 'monounsaturatedFat':
      return t('nutrients.monounsaturatedFatShort', {
        defaultValue: 'Mono. Fat',
      });
    case 'transFat':
      return t('nutrients.transFat', { defaultValue: 'Trans Fat' });
    case 'cholesterol':
      return t('nutrients.cholesterol', { defaultValue: 'Cholesterol' });
    case 'sodium':
      return t('nutrients.sodium', { defaultValue: 'Sodium' });
    case 'potassium':
      return t('nutrients.potassium', { defaultValue: 'Potassium' });
    case 'sugars':
      return t('nutrients.sugars', { defaultValue: 'Sugars' });
    case 'vitaminA':
      return t('nutrients.vitaminA', { defaultValue: 'Vitamin A' });
    case 'vitaminC':
      return t('nutrients.vitaminC', { defaultValue: 'Vitamin C' });
    case 'calcium':
      return t('nutrients.calcium', { defaultValue: 'Calcium' });
    case 'iron':
      return t('nutrients.iron', { defaultValue: 'Iron' });
    case 'caffeineMg':
      return t('nutrients.caffeine', { defaultValue: 'Caffeine' });
    case 'waterMl':
      return t('nutrients.waterContent', { defaultValue: 'Water Content' });
    case 'alcoholG':
      return t('nutrients.alcohol', { defaultValue: 'Alcohol' });
    case 'addedSugars':
      return t('nutrients.addedSugars', { defaultValue: 'Added Sugars' });
    case 'glycemicIndex':
      return t('nutrients.glycemicIndex', { defaultValue: 'Glycemic Index' });
    case 'totalCarbs':
      return t('nutrients.totalCarbs', { defaultValue: 'Total Carbs' });
    case 'netCarbs':
      return t('nutrients.netCarbs', { defaultValue: 'Net Carbs' });
    default:
      return key;
  }
}
