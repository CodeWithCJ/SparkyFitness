import { foodVolumeToMl } from '../utils/servingSizeConversions.ts';
import { ETHANOL_DENSITY_G_PER_ML } from './alcoholUnits.ts';
import { labelServingInMl } from './labelAlcohol.ts';

/** More caffeine than any one serving holds, in mg; a larger reading is an error. */
const MAX_LABEL_CAFFEINE_MG = 1000;

// Spaces within a line: words on separate lines do not belong together.
const GAP = String.raw`[^\S\r\n]`;
const CAFFEINE_WORD = String.raw`(?:caffein[ea]|[ck]offein|caf[eé]ine|cafe[ií]na)`;
const MG_AMOUNT = String.raw`(?<![\d.,])(\d{1,4}(?:[.,]\d{1,2})?)${GAP}?mg\b`;

// "Caffeine 80 mg", "High caffeine content (32 mg/100 ml)", "Koffeingehalt: 32 mg".
const CAFFEINE_THEN_AMOUNT = new RegExp(
  String.raw`${CAFFEINE_WORD}[a-z]*(?:${GAP}+content)?${GAP}*[:(]?${GAP}*${MG_AMOUNT}`,
  'gi'
);
// "160 mg caffeine" only where the sentence starts there, so that in
// "Taurine 1000 mg Caffeine" the taurine is never read as caffeine.
const AMOUNT_THEN_CAFFEINE = new RegExp(
  String.raw`(?:^|\b(?:contains|with|has|provides)${GAP}+)${GAP}*${MG_AMOUNT}${GAP}+(?:of${GAP}+)?(?:natural${GAP}+)?${CAFFEINE_WORD}\b(?!${GAP}*[:(]?${GAP}*\d)`,
  'gim'
);

const PER_VOLUME = new RegExp(
  String.raw`^${GAP}*\(?${GAP}*(?:/|per\b)${GAP}*(\d{1,4}(?:[.,]\d{1,2})?)${GAP}?(ml|l|(?:fl\.?${GAP}*)?oz)\b`,
  'i'
);
const PER_SERVING = new RegExp(
  String.raw`^${GAP}*\(?${GAP}*(?:/|per\b)${GAP}*(?:serving|portion)\b`,
  'i'
);
// Another basis ("per can") or a second column, so the amount's basis is unknown.
const UNKNOWN_BASIS = new RegExp(
  String.raw`^${GAP}*[|(]?${GAP}*(?:/|per\b|\d)`,
  'i'
);

const parseAmount = (printed: string): number =>
  Number(printed.replace(',', '.'));

export interface LabelCaffeine {
  /** mg in one serving, when the label says it that way. */
  caffeine_mg: number | null;
  /** mg in 100 ml, as energy drinks state it. */
  caffeine_mg_per_100ml: number | null;
}

/** The one value found, or null when there is none or the text disagrees. */
function onlyValue(found: Set<number>): number | null {
  const [value] = found;
  return found.size === 1 && value !== undefined ? value : null;
}

function readCaffeine(text: string): LabelCaffeine & { stated: boolean } {
  const perServing = new Set<number>();
  const stated = new Set<number>();
  const per100Ml = new Set<number>();
  for (const pattern of [CAFFEINE_THEN_AMOUNT, AMOUNT_THEN_CAFFEINE]) {
    for (const match of text.matchAll(pattern)) {
      const mg = parseAmount(match[1] ?? '');
      if (mg > MAX_LABEL_CAFFEINE_MG) continue;
      // A bracket closing the amount, as in "Caffeine (32 mg) per 100 ml", is skipped.
      const rest = text
        .slice(match.index + match[0].length)
        .replace(/^[^\S\r\n]*\)/, '');
      const volume = PER_VOLUME.exec(rest);
      if (volume) {
        // On a drink's label an ounce beside caffeine is a fluid ounce.
        const unit = /oz$/i.test(volume[2] ?? '')
          ? 'fl oz'
          : (volume[2] ?? '').toLowerCase();
        const ml = foodVolumeToMl(parseAmount(volume[1] ?? ''), unit);
        if (ml) per100Ml.add(Math.round((mg / ml) * 1000) / 10);
      } else if (PER_SERVING.test(rest)) {
        perServing.add(mg);
        stated.add(mg);
      } else if (!UNKNOWN_BASIS.test(rest)) {
        perServing.add(mg);
      }
    }
  }
  const caffeine_mg = onlyValue(perServing);
  return {
    caffeine_mg,
    caffeine_mg_per_100ml: onlyValue(per100Ml),
    stated: caffeine_mg !== null && onlyValue(stated) === caffeine_mg,
  };
}

/** The caffeine printed on a label, per serving and per 100 ml. */
export function caffeineFromLabelText(text: string): LabelCaffeine {
  const { caffeine_mg, caffeine_mg_per_100ml } = readCaffeine(text);
  return { caffeine_mg, caffeine_mg_per_100ml };
}

/** Whether the label says its caffeine amount is for the serving, not just prints it. */
export function caffeineStatedPerServing(text: string): boolean {
  return readCaffeine(text).stated;
}

/**
 * Caffeine in the serving a label describes. Energy drinks print it per 100 ml,
 * so it is scaled to the serving. Null when the label gives no answer.
 */
export function labelCaffeineMg(
  label: LabelCaffeine & {
    serving_size: number | null;
    serving_unit: string | null;
  }
): number | null {
  const { caffeine_mg, caffeine_mg_per_100ml, serving_size, serving_unit } =
    label;
  if (caffeine_mg_per_100ml === null) return caffeine_mg;
  // The same number in both is the per 100 ml amount repeated, not a serving's.
  const printed =
    caffeine_mg !== null &&
    caffeine_mg > 0 &&
    caffeine_mg !== caffeine_mg_per_100ml;
  if (printed) return caffeine_mg;
  const serving =
    serving_size && serving_unit
      ? labelServingInMl(serving_size, serving_unit)
      : null;
  const ml = serving ? foodVolumeToMl(serving[0], serving[1]) : null;
  if (!ml) return null;
  const mg = Math.round((caffeine_mg_per_100ml * ml) / 10) / 10;
  return mg <= MAX_LABEL_CAFFEINE_MG ? mg : null;
}

// Volume units printed on drinks. Cups and spoons are left out: they also
// measure dry food such as cereal.
const DRINK_UNITS = new Set(['ml', 'l', 'fl oz']);

// Millilitres one dissolved gram takes up.
const CARB_ML_PER_G = 0.62;
const PROTEIN_ML_PER_G = 0.73;
const FAT_ML_PER_G = 1.09;

/**
 * Water in the serving a label describes. Labels rarely print it, so for a
 * drink it is the volume left after alcohol, carbs, protein and fat. Null for
 * anything not measured as a liquid, or when the carbs were not read.
 */
export function labelWaterMl(label: {
  water_ml: number | null;
  alcohol_g: number | null;
  carbs: number | null;
  protein: number | null;
  fat: number | null;
  serving_size: number | null;
  serving_unit: string | null;
}): number | null {
  const { water_ml, carbs } = label;
  if (water_ml !== null && water_ml > 0) return water_ml;
  const serving =
    label.serving_size && label.serving_unit
      ? labelServingInMl(label.serving_size, label.serving_unit)
      : null;
  const serving_size = serving ? serving[0] : label.serving_size;
  const unit = (serving ? serving[1] : (label.serving_unit ?? ''))
    .trim()
    .toLowerCase();
  if (!serving_size || carbs === null || !DRINK_UNITS.has(unit)) {
    return water_ml;
  }
  const volume = foodVolumeToMl(serving_size, unit);
  if (volume === null) return water_ml;
  const water =
    volume -
    (label.alcohol_g ?? 0) / ETHANOL_DENSITY_G_PER_ML -
    carbs * CARB_ML_PER_G -
    (label.protein ?? 0) * PROTEIN_ML_PER_G -
    (label.fat ?? 0) * FAT_ML_PER_G;
  const rounded = Math.round(water);
  return rounded > 0 ? rounded : null;
}
