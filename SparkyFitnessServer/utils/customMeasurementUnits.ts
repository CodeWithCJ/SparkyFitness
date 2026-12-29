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
};

const normalize = (unit: string) => unit.trim().toLowerCase();
const temperatures: Record<string, 'c' | 'f'> = {
  c: 'c',
  '\u00b0c': 'c',
  celsius: 'c',
  f: 'f',
  '\u00b0f': 'f',
  fahrenheit: 'f',
};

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
