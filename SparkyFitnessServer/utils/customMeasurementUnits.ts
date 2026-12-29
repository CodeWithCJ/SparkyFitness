// Conversion factors use kilograms and centimetres as their base units.
const units: Record<string, { family: string; factor: number }> = {
  kg: { family: 'mass', factor: 1 },
  g: { family: 'mass', factor: 0.001 },
  lb: { family: 'mass', factor: 0.45359237 },
  lbs: { family: 'mass', factor: 0.45359237 },
  oz: { family: 'mass', factor: 0.028349523125 },
  cm: { family: 'length', factor: 1 },
  m: { family: 'length', factor: 100 },
  in: { family: 'length', factor: 2.54 },
  inches: { family: 'length', factor: 2.54 },
};

const normalize = (unit: string) => unit.trim().toLowerCase();

// Web's Check-In / Recent Activity (`shouldConvertCustomMeasurement`) treats
// these labels as canonical metric storage (`kg` / `cm`), whereas mobile
// historically stored literal typed values under them. Existing categories with
// these units therefore have ambiguous histories and must not be guessed.
const webCanonicalMetricAliases: Record<string, string> = {
  lbs: 'kg',
  st_lbs: 'kg',
  inches: 'cm',
  ft_in: 'cm',
};

const numericValuePattern = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

/**
 * True when an existing category uses a legacy label (`lbs`, `st_lbs`,
 * `inches`, `ft_in`) that Web stores in metric while Mobile stored literally.
 */
export function isAmbiguousLegacyWebUnit(unit: string): boolean {
  return Object.hasOwn(webCanonicalMetricAliases, normalize(unit));
}

/**
 * Normalizes Web's preference-converted aliases (`lbs` / `st_lbs` -> `kg`,
 * `inches` / `ft_in` -> `cm`) when editing a category's unit so Web Check-In,
 * Recent Activity, Reports, Mobile `customWeightUnits`, and Withings agree on
 * canonical metric storage without double-converting. Literal units (`lb`,
 * `in`, `g`, `oz`, `m`, ...) keep their spelling.
 */
export function canonicalEditTargetUnit(unit: string): string {
  const key = normalize(unit);
  return Object.hasOwn(webCanonicalMetricAliases, key)
    ? webCanonicalMetricAliases[key]
    : unit.trim();
}

/** True when a non-empty value can be safely parsed and converted numerically. */
export function isValidNumericMeasurementValue(value: unknown): boolean {
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return (
      trimmed !== '' &&
      numericValuePattern.test(trimmed) &&
      Number.isFinite(Number(trimmed))
    );
  }
  return false;
}

const temperatures: Record<string, 'c' | 'f'> = {
  c: 'c',
  '\u00b0c': 'c',
  celsius: 'c',
  f: 'f',
  '\u00b0f': 'f',
  fahrenheit: 'f',
};

/** True when a unit belongs to a conversion family supported by convertCustomMeasurement. */
export function isConvertibleCustomUnit(unit: string): boolean {
  const key = normalize(unit);
  return Object.hasOwn(units, key) || Object.hasOwn(temperatures, key);
}

/** Returns null when the units cannot safely describe the same quantity. */
export function convertCustomMeasurement(
  value: number,
  from: string,
  to: string
): number | null {
  const a = normalize(from);
  const b = normalize(to);
  if (a === b && a !== '') return value;
  const sourceTemperature = Object.hasOwn(temperatures, a)
    ? temperatures[a]
    : undefined;
  const targetTemperature = Object.hasOwn(temperatures, b)
    ? temperatures[b]
    : undefined;
  if (sourceTemperature && targetTemperature) {
    const celsius = sourceTemperature === 'c' ? value : ((value - 32) * 5) / 9;
    return targetTemperature === 'c' ? celsius : (celsius * 9) / 5 + 32;
  }
  const source = Object.hasOwn(units, a) ? units[a] : undefined;
  const target = Object.hasOwn(units, b) ? units[b] : undefined;
  if (!source || !target || source.family !== target.family) return null;
  return (value * source.factor) / target.factor;
}
