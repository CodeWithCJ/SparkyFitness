import type { ImportedRecipeIngredient } from '../schemas/api/RecipeSource.api.zod.ts';
import { getConversionFactor } from './servingSizeConversions.ts';

/*
 * Reads an ingredient line as recipes write it ("1 ½ cups flour, sifted",
 * "250g salmon", "2-3 cloves garlic") into an amount, a unit and the rest.
 * Anything it cannot read stays in the name, so nothing is lost.
 */

const UNICODE_FRACTIONS: Record<string, number> = {
  '¼': 0.25,
  '½': 0.5,
  '¾': 0.75,
  '⅓': 1 / 3,
  '⅔': 2 / 3,
  '⅛': 0.125,
  '⅜': 0.375,
  '⅝': 0.625,
  '⅞': 0.875,
  '⅕': 0.2,
};

/** Unit words a line may use, each with the unit the app stores. */
const UNIT_ALIASES: ReadonlyArray<[RegExp, string]> = [
  [/^(cups?|c)$/i, 'cup'],
  [/^(tablespoons?|tbsps?|tbs|tbl|T)$/, 'tbsp'],
  [/^(tablespoons?|tbsps?|tbs|tbl)$/i, 'tbsp'],
  [/^(teaspoons?|tsps?|t)$/, 'tsp'],
  [/^(teaspoons?|tsps?)$/i, 'tsp'],
  [/^(grams?|g|gr)$/i, 'g'],
  [/^(kilograms?|kgs?)$/i, 'kg'],
  [/^(milligrams?|mg)$/i, 'mg'],
  [/^(millilit(er|re)s?|ml)$/i, 'ml'],
  [/^(lit(er|re)s?|l)$/i, 'l'],
  [/^(ounces?|oz)$/i, 'oz'],
  [/^(fl\.?\s?oz|fluid ounces?)$/i, 'fl oz'],
  [/^(pounds?|lbs?)$/i, 'lb'],
  [/^(pinch(es)?)$/i, 'pinch'],
  [/^(cloves?)$/i, 'clove'],
  [/^(cans?|tins?)$/i, 'can'],
  [/^(pieces?|pcs?)$/i, 'piece'],
  [/^(slices?)$/i, 'slice'],
];

function unitOf(word: string): string | null {
  const clean = word.replace(/\.$/, '');
  for (const [pattern, unit] of UNIT_ALIASES) {
    if (pattern.test(clean)) return unit;
  }
  return null;
}

/** "1", "1.5", "1,5", "1/2", "½", "1½" as a number, or null. */
function numberOf(token: string): number | null {
  const fractionChar = [...token].find((ch) => ch in UNICODE_FRACTIONS);
  if (fractionChar) {
    const whole = token.slice(0, token.indexOf(fractionChar));
    const wholeValue = whole ? Number(whole) : 0;
    if (!Number.isFinite(wholeValue)) return null;
    return wholeValue + UNICODE_FRACTIONS[fractionChar]!;
  }
  const fraction = /^(\d+)\/(\d+)$/.exec(token);
  if (fraction) {
    const denominator = Number(fraction[2]);
    return denominator > 0 ? Number(fraction[1]) / denominator : null;
  }
  if (/^\d+([.,]\d+)?$/.test(token)) return Number(token.replace(',', '.'));
  return null;
}

/** Reads one ingredient line. */
export function parseIngredientLine(line: string): ImportedRecipeIngredient {
  const text = line.replace(/\s+/g, ' ').trim();
  // Split a number stuck to its unit ("250g") and a range ("2-3") apart.
  const tokens = text
    .replace(
      /^(\d+(?:[.,]\d+)?|\d+\/\d+|\d*[¼½¾⅓⅔⅛⅜⅝⅞⅕])([a-zA-Z]+)\b/,
      '$1 $2'
    )
    .split(' ');

  let index = 0;
  let quantity: number | null = null;
  const first = tokens[0] ?? '';
  const range = /^(\d+(?:[.,]\d+)?)[-–](\d+(?:[.,]\d+)?)$/.exec(first);
  if (range) {
    quantity = Number(range[1]!.replace(',', '.'));
    index = 1;
  } else {
    const value = numberOf(first);
    if (value !== null) {
      quantity = value;
      index = 1;
      // A mixed number: "1 1/2" or "1 ½".
      const next = tokens[1] ?? '';
      const part = numberOf(next);
      if (part !== null && part < 1 && /^(\d+\/\d+|[¼½¾⅓⅔⅛⅜⅝⅞⅕])$/.test(next)) {
        quantity += part;
        index = 2;
      }
    }
  }

  let unit: string | null = null;
  if (quantity !== null) {
    const two = `${tokens[index] ?? ''} ${tokens[index + 1] ?? ''}`.trim();
    const twoUnit = tokens[index + 1] ? unitOf(two) : null;
    if (twoUnit) {
      unit = twoUnit;
      index += 2;
    } else {
      const one = unitOf(tokens[index] ?? '');
      if (one) {
        unit = one;
        index += 1;
      }
    }
  }

  const name = tokens
    .slice(index)
    .join(' ')
    .replace(/^of\s+/i, '')
    .trim();
  return {
    text,
    quantity: quantity !== null && quantity > 0 ? quantity : null,
    unit,
    name: name || text,
  };
}

/**
 * An imported ingredient line's amount in a food serving's own unit, or null
 * when it cannot be worked out (no amount, or units of different kinds such
 * as cups of flour against a serving in grams). A bare count ("3 eggs") is
 * read as that many servings.
 */
export function importedLineAmount(
  line: Pick<ImportedRecipeIngredient, 'quantity' | 'unit'>,
  serving: { serving_size: number; serving_unit: string }
): number | null {
  if (line.quantity == null || !(line.quantity > 0)) return null;
  if (!line.unit) {
    return serving.serving_size > 0
      ? line.quantity * serving.serving_size
      : null;
  }
  // 1 line unit = factor serving units.
  const factor = getConversionFactor(serving.serving_unit, line.unit);
  return factor == null ? null : line.quantity * factor;
}
