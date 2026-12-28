import type { TFunction } from 'i18next';

/**
 * "2 servings", "1 serving", "250 g". A linked meal's unit is the word
 * "serving", which takes the plural; every other unit is shown as stored.
 */
export const formatQuantityUnit = (
  t: TFunction,
  quantity: number | string | null | undefined,
  unit: string | null | undefined
): string => {
  const amount = quantity ?? '';
  const name = (unit ?? '').trim();
  if (name.toLowerCase() === 'serving' && amount !== '') {
    const count = Number(amount);
    const word = t('common.servingUnit', {
      count: Number.isFinite(count) ? count : 2,
      defaultValue: 'servings',
      defaultValue_one: 'serving',
      defaultValue_other: 'servings',
    });
    return `${amount} ${word}`;
  }
  return `${amount} ${name}`.trim();
};
