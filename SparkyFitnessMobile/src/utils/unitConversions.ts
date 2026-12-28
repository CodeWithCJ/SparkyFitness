/**
 * Unit conversion utilities.
 * All server-side storage is in metric (kg, cm).
 */
import { formatLocalizedNumber } from '../localization';

const LBS_TO_KG = 0.45359237;
const KG_TO_LBS = 1 / LBS_TO_KG;
const LBS_PER_STONE = 14;

const KM_TO_MILES = 0.621371;
const MILES_TO_KM = 1.60934;

const INCHES_TO_CM = 2.54;
const CM_TO_INCHES = 1 / INCHES_TO_CM;
const INCHES_PER_FOOT = 12;

export function lbsToKg(lbs: number): number {
  return lbs * LBS_TO_KG;
}

export function kgToLbs(kg: number): number {
  return kg * KG_TO_LBS;
}

/** Convert a weight value from the user's preferred unit to kg for storage. */
export function weightToKg(value: number, unit: 'kg' | 'lbs'): number {
  return unit === 'lbs' ? lbsToKg(value) : value;
}

/** Convert a weight value from kg (storage) to the user's preferred unit for display. */
export function weightFromKg(kg: number, unit: 'kg' | 'lbs'): number {
  return unit === 'lbs' ? kgToLbs(kg) : kg;
}

/**
 * A stored kg weight in `unit`, rounded to what was typed: storage is
 * numeric(6,2) kg, so 90 lb reads back as 89.99… lb and 5 lb as 4.997… lb.
 * One decimal restores a pound value, two a kilogram one.
 */
export function storedWeightInUnit(kg: number, unit: 'kg' | 'lbs'): number {
  const factor = unit === 'lbs' ? 10 : 100;
  return Math.round(weightFromKg(kg, unit) * factor) / factor;
}

/** Split a kg value into whole stones + remaining lbs. */
export function kgToStonesLbs(kg: number): { stones: number; lbs: number } {
  const totalLbs = kgToLbs(kg);
  // Snap to the nearest whole pound when within float-precision tolerance,
  // so e.g. 6.35029 kg splits cleanly into 1st 0lb instead of 0st 13.999...lb.
  const rounded =
    Math.abs(totalLbs - Math.round(totalLbs)) < 1e-6
      ? Math.round(totalLbs)
      : totalLbs;
  const stones = Math.floor(rounded / LBS_PER_STONE);
  const lbs = rounded - stones * LBS_PER_STONE;
  return { stones, lbs };
}

/** Combine stones + lbs into a single kg value. */
export function stonesLbsToKg(stones: number, lbs: number): number {
  return lbsToKg(stones * LBS_PER_STONE + lbs);
}

/** How the user has chosen to see weights. Server storage is always kg. */
export type WeightDisplayMode = 'kg' | 'lbs' | 'st_lbs';

/** One decimal place, trailing zero dropped ("82.5", "82"). */
const roundForDisplay = (value: number): string =>
  String(Math.round(value * 10) / 10);

/**
 * Formats a stored (kg) weight in the user's display unit, with the unit
 * suffix. Shared by the measurement tiles and the progress-photo screens so
 * the same weight never reads differently in two places.
 */
export function formatWeightDisplay(
  kg: number,
  mode: WeightDisplayMode,
  format: (value: number) => string = roundForDisplay
): string {
  if (mode === 'st_lbs') {
    const { stones, lbs } = kgToStonesLbs(kg);
    // Round the pounds before reading the stone off them. 63.5 kg sits 13.99 lb
    // into its stone, which displays as "14lb" - by definition the next stone -
    // so an unrounded split renders the impossible "9st 14lb" for "10st 0lb".
    const roundedLbs = Math.round(lbs * 10) / 10;
    if (roundedLbs === LBS_PER_STONE) {
      return `${stones + 1}st 0lb`;
    }
    return `${stones}st ${format(roundedLbs)}lb`;
  }
  return `${format(weightFromKg(kg, mode))} ${mode}`;
}

export function kmToMiles(km: number): number {
  return km * KM_TO_MILES;
}

export function milesToKm(miles: number): number {
  return miles * MILES_TO_KM;
}

/** Convert a distance value from the user's preferred unit to km for storage. */
export function distanceToKm(value: number, unit: 'km' | 'miles'): number {
  return unit === 'miles' ? milesToKm(value) : value;
}

/** Convert a distance value from km (storage) to the user's preferred unit for display. */
export function distanceFromKm(km: number, unit: 'km' | 'miles'): number {
  return unit === 'miles' ? kmToMiles(km) : km;
}

export function cmToInches(cm: number): number {
  return cm * CM_TO_INCHES;
}

export function inchesToCm(inches: number): number {
  return inches * INCHES_TO_CM;
}

/** Convert a length value from the user's preferred unit to cm for storage. */
export function lengthToCm(value: number, unit: 'cm' | 'inches'): number {
  return unit === 'inches' ? inchesToCm(value) : value;
}

/** Convert a length value from cm (storage) to the user's preferred unit for display. */
export function lengthFromCm(cm: number, unit: 'cm' | 'inches'): number {
  return unit === 'inches' ? cmToInches(cm) : cm;
}

/** Split a cm value into whole feet + remaining inches. */
export function cmToFeetInches(cm: number): { feet: number; inches: number } {
  const totalInches = cmToInches(cm);
  // Snap to the nearest whole inch when within float-precision tolerance,
  // so e.g. 152.4 cm splits cleanly into 5'0" instead of 4'11.999...".
  const rounded =
    Math.abs(totalInches - Math.round(totalInches)) < 1e-6
      ? Math.round(totalInches)
      : totalInches;
  const feet = Math.floor(rounded / INCHES_PER_FOOT);
  const inches = rounded - feet * INCHES_PER_FOOT;
  return { feet, inches };
}

/** Combine feet + inches into a single cm value. */
export function feetInchesToCm(feet: number, inches: number): number {
  return inchesToCm(feet * INCHES_PER_FOOT + inches);
}

// --- Water / volume helpers ---

export const WATER_UNIT_LABELS: Record<string, string> = {
  ml: 'ml',
  oz: 'oz',
  liter: 'L',
};

const ML_PER_FLUID_OUNCE = 29.5735;
const ML_PER_LITER = 1000;

/**
 * Water is stored in millilitres server-side; every surface that shows it converts to the
 * user's `water_display_unit` at its own edge. An unrecognised unit falls back to ml so a
 * new server-side unit renders a plausible number instead of nothing.
 */
export function volumeFromMl(milliliters: number, unit: string): number {
  switch (unit) {
    case 'oz':
      return milliliters / ML_PER_FLUID_OUNCE;
    case 'liter':
      return milliliters / ML_PER_LITER;
    default:
      return milliliters;
  }
}

/** Inverse of `volumeFromMl`: a volume typed in the user's water unit, as millilitres. */
export function volumeToMl(value: number, unit: string): number {
  switch (unit) {
    case 'oz':
      return value * ML_PER_FLUID_OUNCE;
    case 'liter':
      return value * ML_PER_LITER;
    default:
      return value;
  }
}

/** Decimal places a volume is shown to, per unit — ml is whole, oz one place, litres two. */
function volumeDecimalsForUnit(unit: string): number {
  if (unit === 'oz') return 1;
  if (unit === 'liter') return 2;

  return 0;
}

/** A converted volume as display text in the app locale. */
export function formatVolumeForUnit(value: number, unit: string): string {
  // formatLocalizedNumber keeps thousands grouping and the app locale's
  // decimal separator; maximumFractionDigits alone strips trailing zeros.
  return formatLocalizedNumber(value, {
    maximumFractionDigits: volumeDecimalsForUnit(unit),
  });
}

/** Volume per serving, accounting for servings_per_container. */
export function getServingVolume(container: {
  volume: number;
  servings_per_container?: number | null;
  linked_food_id?: string | null;
}): number | null {
  // A container linked to a food carries volume 0 on purpose: its amount lives
  // on the food, and a volume there would mean "the glass holds more than the
  // food". Dividing that by servings yields 0, which the gauge then reported as
  // "0 ml per container" with a +/- that appeared to add nothing. Null says
  // "not measured in millilitres" so callers can describe the press instead.
  if (container.linked_food_id) return null;
  return container.volume / (container.servings_per_container || 1);
}
