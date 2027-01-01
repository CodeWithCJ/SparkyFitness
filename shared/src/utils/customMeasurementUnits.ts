// Custom category measurement units whose values Web Check-In, Recent Activity,
// and Reports store in canonical metric (`kg` for weight, `cm` for length) and
// convert on display according to the user's preference.
const METRIC_STORED_WEIGHT_UNITS = ['kg', 'lbs', 'st_lbs'] as const;
const METRIC_STORED_LENGTH_UNITS = ['cm', 'inches', 'ft_in'] as const;

const normalize = (unit: string) => unit.trim().toLowerCase();

const metricStoredWeightSet: ReadonlySet<string> = new Set(
  METRIC_STORED_WEIGHT_UNITS
);

const metricStoredLengthSet: ReadonlySet<string> = new Set(
  METRIC_STORED_LENGTH_UNITS
);

// Web's Check-In, Recent Activity, and Reports store these preference-converted
// aliases in canonical metric (`kg` / `cm`).
const webCanonicalMetricAliases: Record<string, 'kg' | 'cm'> = {
  lbs: 'kg',
  st_lbs: 'kg',
  inches: 'cm',
  ft_in: 'cm',
};

// Custom categories whose stored unit is fixed by server readers/writers
// (cycle fertility detection reads `basal_body_temperature` in °C; recovery
// vitals read `Skin Temperature Variation` as a °C delta).
const LOCKED_UNIT_CATEGORY_NAMES: ReadonlySet<string> = new Set([
  'basal_body_temperature',
  'skin temperature variation',
]);

// Conversion factors use kilograms (mass), centimetres (length), and
// millilitres (volume) as their base units.
const units: Record<string, { family: string; factor: number }> = {
  kg: { family: 'mass', factor: 1 },
  g: { family: 'mass', factor: 0.001 },
  lb: { family: 'mass', factor: 0.45359237 },
  lbs: { family: 'mass', factor: 0.45359237 },
  oz: { family: 'mass', factor: 0.028349523125 },
  mm: { family: 'length', factor: 0.1 },
  cm: { family: 'length', factor: 1 },
  m: { family: 'length', factor: 100 },
  km: { family: 'length', factor: 100000 },
  in: { family: 'length', factor: 2.54 },
  inch: { family: 'length', factor: 2.54 },
  inches: { family: 'length', factor: 2.54 },
  ft: { family: 'length', factor: 30.48 },
  foot: { family: 'length', factor: 30.48 },
  feet: { family: 'length', factor: 30.48 },
  yd: { family: 'length', factor: 91.44 },
  mi: { family: 'length', factor: 160934.4 },
  mile: { family: 'length', factor: 160934.4 },
  miles: { family: 'length', factor: 160934.4 },
  ml: { family: 'volume', factor: 1 },
  l: { family: 'volume', factor: 1000 },
};

const temperatures: Record<string, 'c' | 'f'> = {
  c: 'c',
  '\u00b0c': 'c',
  celsius: 'c',
  f: 'f',
  '\u00b0f': 'f',
  fahrenheit: 'f',
};

const numericValuePattern = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

/** True when a custom category unit represents a metric-stored weight (`kg`, `lbs`, `st_lbs`). */
export function isMetricStoredWeightUnit(unit: string): boolean {
  return metricStoredWeightSet.has(normalize(unit));
}

/** True when a custom category unit represents a metric-stored length (`cm`, `inches`, `ft_in`). */
export function isMetricStoredLengthUnit(unit: string): boolean {
  return metricStoredLengthSet.has(normalize(unit));
}

/** True when a custom category unit is stored in canonical metric (`kg` or `cm`). */
export function isMetricStoredCustomUnit(unit: string): boolean {
  const key = normalize(unit);
  return metricStoredWeightSet.has(key) || metricStoredLengthSet.has(key);
}

/**
 * True when a category name is read/written by server health calculations that
 * assume a fixed stored unit (e.g. `basal_body_temperature` in °C, `Skin
 * Temperature Variation` as a °C delta), so its unit cannot be edited.
 */
export function isUnitLockedCustomCategory(categoryName: string): boolean {
  return LOCKED_UNIT_CATEGORY_NAMES.has(normalize(categoryName));
}

/**
 * True when `unit` is allowed for a locked server-read category (Celsius-scale
 * or legacy `'health'` placeholder for temperature categories; any unit for
 * non-locked categories).
 */
export function isAllowedLockedCategoryUnit(
  categoryName: string,
  unit: string
): boolean {
  if (!isUnitLockedCustomCategory(categoryName)) return true;
  const key = normalize(unit);
  return key === 'health' || areSameScaleCustomUnits(unit, '\u00b0c');
}

/**
 * True when a unit is one of Web's legacy metric-stored imperial aliases
 * (`lbs`, `st_lbs`, `inches`, `ft_in`), which Web stores in `kg`/`cm` while
 * older Mobile entries stored literally.
 */
export function isWebCanonicalMetricAlias(unit: string): boolean {
  return Object.hasOwn(webCanonicalMetricAliases, normalize(unit));
}

/**
 * Resolves Web's preference-converted aliases (`lbs` / `st_lbs` -> `kg`,
 * `inches` / `ft_in` -> `cm`) to their canonical metric storage unit. Literal
 * units (`lb`, `in`, `g`, `km`, `miles`, ...) keep their trimmed spelling.
 */
export function canonicalCustomStorageUnit(unit: string): string {
  const key = normalize(unit);
  const canonical = Object.hasOwn(webCanonicalMetricAliases, key)
    ? webCanonicalMetricAliases[key]
    : undefined;
  return canonical ?? unit.trim();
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

/** True when a unit belongs to a conversion family supported by convertCustomMeasurement. */
export function isConvertibleCustomUnit(unit: string): boolean {
  const key = normalize(unit);
  return Object.hasOwn(units, key) || Object.hasOwn(temperatures, key);
}

/**
 * True when two units describe the exact same physical scale (e.g. `mi` and
 * `miles`, or `°C` and `C`), so values require no numerical scaling.
 */
export function areSameScaleCustomUnits(from: string, to: string): boolean {
  const a = normalize(from);
  const b = normalize(to);
  if (a === b && a !== '') return true;
  const sourceTemp = Object.hasOwn(temperatures, a)
    ? temperatures[a]
    : undefined;
  const targetTemp = Object.hasOwn(temperatures, b)
    ? temperatures[b]
    : undefined;
  if (sourceTemp && targetTemp) return sourceTemp === targetTemp;
  const source = Object.hasOwn(units, a) ? units[a] : undefined;
  const target = Object.hasOwn(units, b) ? units[b] : undefined;
  return Boolean(
    source &&
    target &&
    source.family === target.family &&
    source.factor === target.factor
  );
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
    if (sourceTemperature === targetTemperature) return value;
    const celsius = sourceTemperature === 'c' ? value : ((value - 32) * 5) / 9;
    return targetTemperature === 'c' ? celsius : (celsius * 9) / 5 + 32;
  }
  const source = Object.hasOwn(units, a) ? units[a] : undefined;
  const target = Object.hasOwn(units, b) ? units[b] : undefined;
  if (!source || !target || source.family !== target.family) return null;
  if (source.factor === target.factor) return value;
  return (value * source.factor) / target.factor;
}
