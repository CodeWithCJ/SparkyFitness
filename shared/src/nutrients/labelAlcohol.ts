import { alcoholGramsForServing } from './alcoholUnits.ts';

/** The strongest drink a label can plausibly state, in % by volume. */
const MAX_LABEL_ABV = 96;

// Spaces within a line: words on separate lines do not belong together.
const GAP = String.raw`[^\S\r\n]`;
const PERCENT = String.raw`(?<![\d.,])(\d{1,2}(?:[.,]\d{1,2})?)${GAP}?%`;
const ALCOHOL_WORD = String.raw`(?:alc(?:ohol)?|alk(?:ohol)?|abv)`;
const VOLUME_WORD = String.raw`vol(?:ume)?`;

// The ways a label states its strength: "5% ABV", "5% alc./vol", "12,5 % vol",
// "ALC. 5% BY VOL", "Alcohol by volume: 5%". A percentage with none of these
// words beside it (a daily value, a fruit content) is never read, nor is a sugar alcohol.
const ABV_PATTERNS = [
  new RegExp(
    String.raw`${PERCENT}${GAP}*(?:by${GAP}+)?(?:${ALCOHOL_WORD}|${VOLUME_WORD})\b`,
    'gi'
  ),
  new RegExp(
    String.raw`(?<!\bsugars?[\s-]+)\b${ALCOHOL_WORD}\b\.?(?:${GAP}*(?:by|/)${GAP}*${VOLUME_WORD}\b\.?)?(?:${GAP}+content)?${GAP}*:?${GAP}*${PERCENT}`,
    'gi'
  ),
];

/**
 * The strength printed on a label, in % by volume, or null when the text states
 * none or states two different ones.
 */
export function abvFromLabelText(text: string): number | null {
  const found = new Set<number>();
  for (const pattern of ABV_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      const percent = Number(match[1]?.replace(',', '.'));
      if (percent <= MAX_LABEL_ABV) found.add(percent);
    }
  }
  const [abv] = found;
  return found.size === 1 && abv !== undefined ? abv : null;
}

const VOLUME_TO_ML: readonly [RegExp, number][] = [
  [/^(?:mls?|milliliters?|millilitres?)$/, 1],
  [/^(?:cl|centiliters?|centilitres?)$/, 10],
  [/^(?:dl|deciliters?|decilitres?)$/, 100],
  [/^(?:l|lit(?:er|re)s?)$/, 1000],
];

/** A serving in a spelled-out, centi- or decilitre unit as ml; else as given. */
export function labelServingInMl(size: number, unit: string): [number, string] {
  const name = unit.trim().toLowerCase();
  for (const [pattern, perUnit] of VOLUME_TO_ML) {
    if (pattern.test(name)) return [size * perUnit, 'ml'];
  }
  return [size, unit];
}

/**
 * Grams of alcohol in the serving a label describes. Labels usually print the
 * strength and not the grams, so grams come from the strength unless the label
 * printed them. Null when neither gives an answer, so the field stays empty
 * for the person to fill in instead of claiming 0 g.
 */
export function labelAlcoholGrams(label: {
  alcohol_g: number | null;
  abv_percent: number | null;
  serving_size: number | null;
  serving_unit: string | null;
}): number | null {
  const { alcohol_g, abv_percent, serving_size, serving_unit } = label;
  if (alcohol_g !== null && alcohol_g > 0) return alcohol_g;
  if (abv_percent === null || abv_percent > MAX_LABEL_ABV) return alcohol_g;
  if (abv_percent === 0) return 0;
  if (serving_size === null || serving_unit === null) return null;
  const [size, unit] = labelServingInMl(serving_size, serving_unit);
  const grams = alcoholGramsForServing(size, unit, abv_percent);
  return grams > 0 ? grams : null;
}
