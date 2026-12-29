import {
  abvFromLabelText,
  caffeineFromLabelText,
  caffeineStatedPerServing,
  foodVolumeToMl,
  labelAlcoholGrams,
  labelCaffeineMg,
  labelServingInMl,
  labelWaterMl,
} from '@workspace/shared';
import OnDeviceNutritionModule, {
  type OnDeviceAvailabilityStatus,
  type OnDeviceDownloadProgressEvent,
  type OnDeviceLabelExtraction,
} from '../../modules/on-device-nutrition';
import type { LabelScanResult } from './api/externalFoodSearchApi';
import { addLog } from './LogService';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';

const MAX_CALORIES = 3000;
const MAX_GRAMS = 500;
const MAX_MG = 20000;
// Atwater energy from macros may differ from the printed value (rounding,
// fiber, sugar alcohols), so allow a generous band before distrusting it.
const ENERGY_TOLERANCE = 0.35;
const DOWNLOAD_POLL_INTERVAL_MS = 2000;
const MAX_CONSECUTIVE_DOWNLOAD_POLL_ERRORS = 3;
const GROUNDING_EPSILON = 1e-6;

export interface OnDeviceLabelScanSnapshot {
  status: OnDeviceAvailabilityStatus;
  isAvailable: boolean;
  isChecking: boolean;
  downloadProgress: OnDeviceDownloadProgressEvent | null;
}

const listeners = new Set<() => void>();
let cachedStatus: OnDeviceAvailabilityStatus | null = null;
let isChecking = false;
let downloadProgress: OnDeviceDownloadProgressEvent | null = null;
let inFlightCheck: Promise<OnDeviceAvailabilityStatus> | null = null;
let inFlightDownload: Promise<'available' | 'unavailable'> | null = null;
let downloadPollTimer: ReturnType<typeof setTimeout> | null = null;
let consecutiveDownloadPollErrors = 0;
let statusGeneration = 0;
let snapshot: OnDeviceLabelScanSnapshot = {
  status: 'unavailable',
  isAvailable: false,
  isChecking: false,
  downloadProgress: null,
};

function safeNativeIsAvailable(): boolean {
  try {
    return OnDeviceNutritionModule?.isAvailable() === true;
  } catch {
    return false;
  }
}

function normalizeAvailabilityStatus(
  value: unknown
): OnDeviceAvailabilityStatus {
  return value === 'available' ||
    value === 'downloadable' ||
    value === 'downloading' ||
    value === 'unavailable'
    ? value
    : 'unavailable';
}

function computeEffectiveStatus(): OnDeviceAvailabilityStatus {
  if (cachedStatus !== null) return cachedStatus;
  return safeNativeIsAvailable() ? 'available' : 'unavailable';
}

function syncSnapshot(): boolean {
  const effectiveStatus = computeEffectiveStatus();
  const effectiveAvailable = effectiveStatus === 'available';
  if (
    snapshot.status === effectiveStatus &&
    snapshot.isAvailable === effectiveAvailable &&
    snapshot.isChecking === isChecking &&
    snapshot.downloadProgress === downloadProgress
  ) {
    return false;
  }
  snapshot = {
    status: effectiveStatus,
    isAvailable: effectiveAvailable,
    isChecking,
    downloadProgress,
  };
  return true;
}

function clearDownloadPollTimer(): void {
  if (downloadPollTimer !== null) {
    clearTimeout(downloadPollTimer);
    downloadPollTimer = null;
  }
}

function syncDownloadPoll(): void {
  const shouldPoll =
    cachedStatus === 'downloading' &&
    inFlightDownload === null &&
    inFlightCheck === null &&
    listeners.size > 0 &&
    typeof OnDeviceNutritionModule?.getAvailabilityStatus === 'function';

  if (!shouldPoll) {
    clearDownloadPollTimer();
    return;
  }

  if (downloadPollTimer !== null) {
    return;
  }

  downloadPollTimer = setTimeout(() => {
    downloadPollTimer = null;
    if (
      cachedStatus !== 'downloading' ||
      inFlightDownload !== null ||
      listeners.size === 0
    ) {
      return;
    }
    void checkOnDeviceLabelScanStatus();
  }, DOWNLOAD_POLL_INTERVAL_MS);
}

function notifyListeners(): void {
  if (!syncSnapshot()) return;
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeOnDeviceLabelScanStatus(
  listener: () => void
): () => void {
  listeners.add(listener);
  syncDownloadPoll();
  return () => {
    listeners.delete(listener);
    syncDownloadPoll();
  };
}

export function getOnDeviceLabelScanSnapshot(): OnDeviceLabelScanSnapshot {
  syncSnapshot();
  return snapshot;
}

export function isOnDeviceLabelScanAvailable(): boolean {
  return computeEffectiveStatus() === 'available';
}

export async function checkOnDeviceLabelScanStatus(): Promise<OnDeviceAvailabilityStatus> {
  if (!OnDeviceNutritionModule) {
    consecutiveDownloadPollErrors = 0;
    cachedStatus = null;
    isChecking = false;
    notifyListeners();
    return 'unavailable';
  }

  if (typeof OnDeviceNutritionModule.getAvailabilityStatus !== 'function') {
    consecutiveDownloadPollErrors = 0;
    cachedStatus = null;
    isChecking = false;
    const status: OnDeviceAvailabilityStatus = safeNativeIsAvailable()
      ? 'available'
      : 'unavailable';
    notifyListeners();
    return status;
  }

  if (inFlightDownload) {
    return 'downloading';
  }

  if (inFlightCheck) {
    return inFlightCheck;
  }

  const getAvailabilityStatus = OnDeviceNutritionModule.getAvailabilityStatus;
  const generation = statusGeneration;
  isChecking = true;
  notifyListeners();

  inFlightCheck = (async () => {
    try {
      const rawStatus = await getAvailabilityStatus.call(
        OnDeviceNutritionModule
      );
      if (generation !== statusGeneration || inFlightDownload) {
        return inFlightDownload ? 'downloading' : computeEffectiveStatus();
      }
      consecutiveDownloadPollErrors = 0;
      const nextStatus = normalizeAvailabilityStatus(rawStatus);
      cachedStatus = nextStatus;
      if (nextStatus !== 'downloading') {
        downloadProgress = null;
      }
      return nextStatus;
    } catch (error) {
      addLog(
        `[Label Scan] Failed to check on-device availability: ${error instanceof Error ? error.message : String(error)}`,
        'WARNING'
      );
      if (generation !== statusGeneration || inFlightDownload) {
        return inFlightDownload ? 'downloading' : computeEffectiveStatus();
      }
      if (
        cachedStatus === 'downloading' &&
        consecutiveDownloadPollErrors < MAX_CONSECUTIVE_DOWNLOAD_POLL_ERRORS
      ) {
        consecutiveDownloadPollErrors += 1;
        return 'downloading';
      }
      consecutiveDownloadPollErrors = 0;
      cachedStatus = 'unavailable';
      downloadProgress = null;
      return 'unavailable';
    } finally {
      isChecking = false;
      inFlightCheck = null;
      notifyListeners();
      syncDownloadPoll();
    }
  })();

  return inFlightCheck;
}

async function resolvePostFailureStatus(): Promise<OnDeviceAvailabilityStatus> {
  if (typeof OnDeviceNutritionModule?.getAvailabilityStatus !== 'function') {
    return 'unavailable';
  }
  try {
    const refreshed = await OnDeviceNutritionModule.getAvailabilityStatus();
    return normalizeAvailabilityStatus(refreshed);
  } catch {
    return 'unavailable';
  }
}

export async function downloadOnDeviceLabelScanModel(): Promise<
  'available' | 'unavailable'
> {
  if (
    !OnDeviceNutritionModule ||
    typeof OnDeviceNutritionModule.downloadModel !== 'function'
  ) {
    return isOnDeviceLabelScanAvailable() ? 'available' : 'unavailable';
  }

  if (inFlightDownload) {
    return inFlightDownload;
  }

  const downloadModel = OnDeviceNutritionModule.downloadModel;
  statusGeneration += 1;
  consecutiveDownloadPollErrors = 0;
  clearDownloadPollTimer();
  cachedStatus = 'downloading';
  downloadProgress = { status: 'started' };
  notifyListeners();

  let settled = false;
  let subscription: { remove?: () => void } | null = null;
  if (typeof OnDeviceNutritionModule.addListener === 'function') {
    try {
      subscription = OnDeviceNutritionModule.addListener(
        'onDownloadProgress',
        (event: OnDeviceDownloadProgressEvent) => {
          if (settled) return;
          downloadProgress = event;
          cachedStatus = 'downloading';
          notifyListeners();
        }
      );
    } catch {
      subscription = null;
    }
  }

  inFlightDownload = (async () => {
    try {
      const result = await downloadModel.call(OnDeviceNutritionModule);
      settled = true;
      if (result === 'available') {
        cachedStatus = 'available';
        downloadProgress = null;
        return 'available';
      }
      const refreshed = await resolvePostFailureStatus();
      cachedStatus = refreshed;
      downloadProgress = null;
      return refreshed === 'available' ? 'available' : 'unavailable';
    } catch (error) {
      settled = true;
      addLog(
        `[Label Scan] On-device model download failed: ${error instanceof Error ? error.message : String(error)}`,
        'WARNING'
      );
      const refreshed = await resolvePostFailureStatus();
      cachedStatus = refreshed;
      downloadProgress = null;
      return refreshed === 'available' ? 'available' : 'unavailable';
    } finally {
      settled = true;
      try {
        subscription?.remove?.();
      } catch {
        // Ignore cleanup errors from native event emitter.
      }
      inFlightDownload = null;
      notifyListeners();
      syncDownloadPoll();
    }
  })();

  return inFlightDownload;
}

export function __resetOnDeviceLabelScanStateForTests(): void {
  clearDownloadPollTimer();
  consecutiveDownloadPollErrors = 0;
  cachedStatus = null;
  isChecking = false;
  downloadProgress = null;
  inFlightCheck = null;
  inFlightDownload = null;
  statusGeneration = 0;
  snapshot = {
    status: 'unavailable',
    isAvailable: false,
    isChecking: false,
    downloadProgress: null,
  };
  listeners.clear();
}

function inRange(value: number | null, max: number): boolean {
  return (
    value === null || (Number.isFinite(value) && value >= 0 && value <= max)
  );
}

/**
 * Rejects a model extraction that cannot be a real label so the caller falls
 * back to the server instead of pre-filling invented numbers.
 */
export function isPlausibleLabel(r: OnDeviceLabelExtraction): boolean {
  const { calories, protein, carbs, fat, sugars, fiber } = r;
  if (calories === null || protein === null || carbs === null || fat === null) {
    return false;
  }
  if (!inRange(calories, MAX_CALORIES)) return false;
  for (const g of [
    protein,
    carbs,
    fat,
    sugars,
    fiber,
    r.saturated_fat,
    r.trans_fat,
  ]) {
    if (!inRange(g, MAX_GRAMS)) return false;
  }
  for (const mg of [r.sodium, r.cholesterol, r.potassium, r.calcium, r.iron]) {
    if (!inRange(mg, MAX_MG)) return false;
  }
  if (sugars !== null && sugars > carbs + 0.5) return false;
  if (fiber !== null && fiber > carbs + 0.5) return false;
  if (r.saturated_fat !== null && r.saturated_fat > fat + 0.5) return false;
  const atwater = protein * 4 + carbs * 4 + fat * 9;
  if (calories > 20 && atwater > 0) {
    if (
      Math.abs(calories - atwater) / Math.max(calories, atwater) >
      ENERGY_TOLERANCE
    ) {
      return false;
    }
  }
  return true;
}

// Units a per-100 basis can be read in when the label counts liquids by volume.
const VOLUME_UNITS = new Set(['ml', 'l', 'cl', 'dl', 'oz', 'fl oz', 'cup']);

// A comma between groups of three ("1,000", "12,345.5") is a thousands
// separator; any other comma ("1,5", "0,500") is a decimal comma.
const NUMBER_PATTERN = /[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?|\d+(?:[.,]\d+)?/g;

function parsePrintedNumber(printed: string): number {
  return Number(
    /^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/.test(printed)
      ? printed.replace(/,/g, '')
      : printed.replace(',', '.')
  );
}

const NUTRIENT_LABELS: { key: string; pattern: RegExp }[] = [
  { key: 'serving_size', pattern: /\b(?:serving|portion|serv\.?)\s+size\b/gi },
  { key: 'calories', pattern: /\b(?:calories?|energy)\b/gi },
  { key: 'protein', pattern: /\bproteins?\b/gi },
  { key: 'carbs', pattern: /\b(?:carbohydrates?|carbs?)(?:\.(?!\w)|\b)/gi },
  { key: 'fat', pattern: /\bfat\b/gi },
  { key: 'fiber', pattern: /\b(?:dietary\s+)?fiber\b/gi },
  { key: 'saturated_fat', pattern: /\b(?:saturated|sat\.?)\s+fat\b/gi },
  { key: 'trans_fat', pattern: /\btrans\s+fat\b/gi },
  { key: 'sodium', pattern: /\bsodium\b/gi },
  { key: 'added_sugars', pattern: /\badded\s+sugars?\b/gi },
  { key: 'sugars', pattern: /\b(?:total\s+)?sugars?\b/gi },
  { key: 'cholesterol', pattern: /\b(?:cholesterol\b|cholest\.?(?!\w))/gi },
  { key: 'potassium', pattern: /\b(?:potassium\b|potas\.?(?!\w))/gi },
  { key: 'calcium', pattern: /\bcalcium\b/gi },
  { key: 'iron', pattern: /\biron\b/gi },
];

function nutrientHits(text: string): { key: string; index: number }[] {
  const hits: { key: string; index: number }[] = [];
  for (const { key, pattern } of NUTRIENT_LABELS) {
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) {
      const index = match.index ?? 0;
      if (
        key === 'sugars' &&
        /\badded\s+$/.test(
          text.slice(Math.max(0, index - 16), index).toLowerCase()
        )
      ) {
        continue;
      }
      if (key === 'fat') {
        const before = text.slice(Math.max(0, index - 16), index).toLowerCase();
        if (/(?:saturated|\bsat\.?|trans)\s*$/.test(before)) continue;
      }
      hits.push({ key, index });
    }
  }
  hits.sort((a, b) => a.index - b.index);
  return hits;
}

type MassUnit = 'g' | 'mg';

const MASS_FIELD_UNITS: Readonly<Record<string, MassUnit>> = {
  protein: 'g',
  carbs: 'g',
  fat: 'g',
  fiber: 'g',
  saturated_fat: 'g',
  trans_fat: 'g',
  sugars: 'g',
  sodium: 'mg',
  cholesterol: 'mg',
  potassium: 'mg',
  calcium: 'mg',
  iron: 'mg',
};

const MASS_UNIT_TO_MG: Readonly<Record<string, number>> = {
  kg: 1_000_000,
  g: 1_000,
  mg: 1,
  mcg: 0.001,
  µg: 0.001,
  μg: 0.001,
};

const VOLUME_UNIT_TO_ML: Readonly<Record<string, number>> = {
  l: 1_000,
  dl: 100,
  cl: 10,
  ml: 1,
};

const UNIT_ALIASES: Readonly<Record<string, string>> = {
  kilogram: 'kg',
  kilograms: 'kg',
  gram: 'g',
  grams: 'g',
  gm: 'g',
  gms: 'g',
  gr: 'g',
  grs: 'g',
  milligram: 'mg',
  milligrams: 'mg',
  mgs: 'mg',
  microgram: 'mcg',
  micrograms: 'mcg',
  mcgs: 'mcg',
  µg: 'mcg',
  μg: 'mcg',
  milliliter: 'ml',
  milliliters: 'ml',
  millilitre: 'ml',
  millilitres: 'ml',
  mls: 'ml',
  liter: 'l',
  liters: 'l',
  litre: 'l',
  litres: 'l',
  cal: 'kcal',
  cals: 'kcal',
  kcals: 'kcal',
  kjs: 'kj',
  floz: 'fl oz',
  ounce: 'oz',
  ounces: 'oz',
  cups: 'cup',
  tablespoon: 'tbsp',
  tablespoons: 'tbsp',
  teaspoon: 'tsp',
  teaspoons: 'tsp',
  pieces: 'piece',
  pc: 'piece',
  pcs: 'piece',
  slices: 'slice',
  tablets: 'tablet',
  capsules: 'capsule',
  scoops: 'scoop',
  packets: 'packet',
  bars: 'bar',
  cans: 'can',
  bottles: 'bottle',
  servings: 'serving',
  portions: 'portion',
  lbs: 'lb',
};

const EXPLICIT_UNIT_PATTERN =
  /^[^\S\r\n]*(fl\.?[^\S\r\n]*oz\.?|kilograms?|milligrams?|micrograms?|grams?|millilit(?:er|re)s?|lit(?:er|re)s?|tablespoons?|teaspoons?|ounces?|kg|mgs?|mcgs?|µg|μg|gms?|grs?|g|mls?|cl|dl|l|kcals?|cals?|kjs?|iu|oz\.?|cups?|tbsp\.?|tsp\.?|pieces?|pcs?\.?|slices?|tablets?|capsules?|scoops?|packets?|bars?|cans?|bottles?|servings?|portions?|lbs?\.?)(?![a-zA-Zµμ])/i;

const TRAILING_WORD_PATTERN = /^[^\S\r\n]*([a-zA-Zµμ]+\.?)(?![a-zA-Zµμ])/;

// Words that can immediately follow a unitless number on a nutrition label
// without naming a unit of measure.
const NON_UNIT_WORDS = new Set([
  'per',
  'from',
  'of',
  'or',
  'and',
  'to',
  'in',
  'at',
  'about',
  'approx',
  'each',
  'daily',
  'dv',
  'as',
  'less',
  'than',
  'not',
  'incl',
  'includes',
  'including',
  'total',
  'added',
  'dietary',
  'saturated',
  'sat',
  'trans',
  'calories',
  'calorie',
  'energy',
  'protein',
  'proteins',
  'carbs',
  'carb',
  'carbohydrates',
  'carbohydrate',
  'fat',
  'fiber',
  'sodium',
  'sugars',
  'sugar',
  'cholesterol',
  'cholest',
  'potassium',
  'potas',
  'calcium',
  'iron',
  'vitamin',
  'vit',
  'serv',
]);

function normalizeUnitToken(raw: string): string {
  const compact = raw
    .trim()
    .toLowerCase()
    .replace(/\./g, '')
    .replace(/\s+/g, ' ');
  return UNIT_ALIASES[compact] ?? compact;
}

function isPluralOf(singular: string, plural: string): boolean {
  if (singular.length < 2) return false;
  if (`${singular}s` === plural) return true;
  if (/(?:ch|sh|x|z|s)$/.test(singular) && `${singular}es` === plural) {
    return true;
  }
  if (/[^aeiou]y$/.test(singular) && `${singular.slice(0, -1)}ies` === plural) {
    return true;
  }
  if (singular.endsWith('f') && `${singular.slice(0, -1)}ves` === plural) {
    return true;
  }
  if (singular.endsWith('fe') && `${singular.slice(0, -2)}ves` === plural) {
    return true;
  }
  return false;
}

function nonMetricUnitsMatch(a: string, b: string): boolean {
  return a === b || isPluralOf(a, b) || isPluralOf(b, a);
}

interface PrintedQuantity {
  value: number;
  unit: string | null;
  start: number;
  end: number;
  denominators?: PrintedQuantity[];
}

const PER_DENOMINATOR_PREFIX_PATTERN = /\bper[^\S\r\n]*$/i;

function denominatorMatchesExtractionBasis(
  denom: PrintedQuantity,
  extraction: OnDeviceLabelExtraction
): boolean {
  if (!denom.unit) return false;
  if (extraction.values_are_per_100) {
    const normalizedUnit = normalizeUnitToken(extraction.serving_unit ?? '');
    const basisUnit = VOLUME_UNITS.has(normalizedUnit) ? 'ml' : 'g';
    return quantityMatches(denom, 100, basisUnit);
  }
  if (
    typeof extraction.serving_size !== 'number' ||
    extraction.serving_size <= 0
  ) {
    return false;
  }
  const servingTargetUnit = resolveTargetUnit(
    'serving_size',
    extraction.serving_unit
  );
  if (
    denom.value === 1 &&
    (denom.unit === 'serving' || denom.unit === 'portion') &&
    ((servingTargetUnit !== 'serving' && servingTargetUnit !== 'portion') ||
      extraction.serving_size === 1)
  ) {
    return true;
  }
  return quantityMatches(denom, extraction.serving_size, servingTargetUnit);
}

function printedQuantities(
  text: string,
  attachPerDenominators = false
): PrintedQuantity[] {
  const results: PrintedQuantity[] = [];
  let pendingDenominators: PrintedQuantity[] = [];
  for (const match of text.matchAll(new RegExp(NUMBER_PATTERN.source, 'g'))) {
    const value = parsePrintedNumber(match[0]);
    if (!Number.isFinite(value)) continue;
    const start = match.index ?? 0;
    const numEnd = start + match[0].length;
    const after = text.slice(numEnd);
    // Exclude % Daily Value percentages from nutrient/serving quantities.
    if (/^[^\S\r\n]*%/.test(after)) continue;
    let quantity: PrintedQuantity;
    const unitMatch = EXPLICIT_UNIT_PATTERN.exec(after);
    if (unitMatch) {
      quantity = {
        value,
        unit: normalizeUnitToken(unitMatch[1]),
        start,
        end: numEnd + unitMatch[0].length,
      };
    } else {
      const wordMatch = TRAILING_WORD_PATTERN.exec(after);
      if (wordMatch) {
        const token = wordMatch[1].toLowerCase().replace(/\./g, '');
        const isNonUnit = NON_UNIT_WORDS.has(token);
        quantity = {
          value,
          unit: isNonUnit ? null : normalizeUnitToken(token),
          start,
          end: isNonUnit ? numEnd : numEnd + wordMatch[0].length,
        };
      } else {
        quantity = { value, unit: null, start, end: numEnd };
      }
    }
    if (
      attachPerDenominators &&
      PER_DENOMINATOR_PREFIX_PATTERN.test(text.slice(0, start))
    ) {
      const prev = results[results.length - 1];
      if (
        prev &&
        Number.isFinite(prev.value) &&
        !prev.denominators &&
        !/[;|]/.test(text.slice(prev.end, start))
      ) {
        (prev.denominators ??= []).push(quantity);
      } else {
        const lastPending = pendingDenominators[pendingDenominators.length - 1];
        if (lastPending && /[;|]/.test(text.slice(lastPending.end, start))) {
          results.push({
            value: Number.NaN,
            unit: null,
            start: lastPending.start,
            end: lastPending.end,
          });
          pendingDenominators = [];
        }
        pendingDenominators.push(quantity);
      }
      continue;
    }
    if (pendingDenominators.length > 0) {
      const lastPending = pendingDenominators[pendingDenominators.length - 1];
      if (/[;|]/.test(text.slice(lastPending.end, start))) {
        results.push({
          value: Number.NaN,
          unit: null,
          start: lastPending.start,
          end: lastPending.end,
        });
      } else {
        quantity.denominators = pendingDenominators;
      }
      pendingDenominators = [];
    }
    results.push(quantity);
  }
  if (attachPerDenominators && pendingDenominators.length > 0) {
    return [];
  }
  return results;
}

function resolveTargetUnit(
  key: string,
  servingUnit?: string | null
): string | null {
  if (key === 'calories') return 'kcal';
  if (key === 'serving_size') {
    const raw = servingUnit?.trim();
    return normalizeUnitToken(raw || 'g');
  }
  return MASS_FIELD_UNITS[key] ?? null;
}

function quantityMatches(
  printed: PrintedQuantity,
  expected: number,
  expectedUnit: string | null
): boolean {
  if (!expectedUnit || !printed.unit) {
    return printed.value === expected;
  }
  const expectedMass = MASS_UNIT_TO_MG[expectedUnit];
  if (expectedMass !== undefined) {
    const printedMass = MASS_UNIT_TO_MG[printed.unit];
    if (printedMass === undefined) return false;
    const converted = (printed.value * printedMass) / expectedMass;
    return Math.abs(converted - expected) <= GROUNDING_EPSILON;
  }
  const expectedVolume = VOLUME_UNIT_TO_ML[expectedUnit];
  if (expectedVolume !== undefined) {
    const printedVolume = VOLUME_UNIT_TO_ML[printed.unit];
    if (printedVolume === undefined) return false;
    const converted = (printed.value * printedVolume) / expectedVolume;
    return Math.abs(converted - expected) <= GROUNDING_EPSILON;
  }
  return (
    nonMetricUnitsMatch(printed.unit, expectedUnit) &&
    printed.value === expected
  );
}

const SLASH_SEPARATOR_PATTERN = /^[^\S\r\n]*\/[^\S\r\n]*$/;

function quantitySpanEnd(q: PrintedQuantity): number {
  return q.denominators
    ? Math.max(q.end, ...q.denominators.map((d) => d.end))
    : q.end;
}

function withAddedDenominators(
  target: PrintedQuantity,
  extra: PrintedQuantity[]
): PrintedQuantity {
  if (extra.length === 0) return target;
  return {
    ...target,
    denominators: [...(target.denominators ?? []), ...extra],
  };
}

function isBasisDenominatorUnit(unit: string | null): boolean {
  return (
    unit !== null &&
    (unit in MASS_UNIT_TO_MG ||
      unit in VOLUME_UNIT_TO_ML ||
      unit === 'serving' ||
      unit === 'portion')
  );
}

function resolveCalorieQuantities(
  slice: string,
  quantities: PrintedQuantity[]
): PrintedQuantity[] {
  const resolved: PrintedQuantity[] = [];
  for (let i = 0; i < quantities.length; i += 1) {
    const curr = quantities[i];
    const next = quantities[i + 1];
    const currEnd = quantitySpanEnd(curr);
    if (
      next &&
      SLASH_SEPARATOR_PATTERN.test(slice.slice(currEnd, next.start))
    ) {
      const afterNext = quantities[i + 2];
      const nextEnd = quantitySpanEnd(next);
      if (
        afterNext &&
        SLASH_SEPARATOR_PATTERN.test(slice.slice(nextEnd, afterNext.start))
      ) {
        return [];
      }
      if (curr.unit === 'kj' && (next.unit === 'kcal' || next.unit === null)) {
        resolved.push(withAddedDenominators(next, curr.denominators ?? []));
      } else if (
        next.unit === 'kj' &&
        (curr.unit === 'kcal' || curr.unit === null)
      ) {
        resolved.push(withAddedDenominators(curr, next.denominators ?? []));
      } else if (curr.unit === 'kcal' && next.unit === 'kcal') {
        resolved.push(curr, next);
      } else if (curr.unit === 'kcal' && isBasisDenominatorUnit(next.unit)) {
        resolved.push(
          withAddedDenominators(curr, [next, ...(next.denominators ?? [])])
        );
      } else {
        return [];
      }
      i += 1;
      continue;
    }
    if (curr.unit === 'kcal' || curr.unit === null) {
      resolved.push(curr);
    }
  }
  return resolved.length > 2 ? [] : resolved;
}

/** Quantities printed beside this nutrient, up to the next nutrient or line end. */
function quantitiesBeside(text: string, key: string): PrintedQuantity[] {
  const hits = nutrientHits(text);
  const hit = hits.find((item) => item.key === key);
  if (!hit) return [];
  const next = hits.find((item) => item.index > hit.index);
  let end = next?.index ?? text.length;
  const newline = text.indexOf('\n', hit.index);
  if (newline >= 0 && newline < end) end = newline;
  const slice = text.slice(hit.index, end);
  const quantities = printedQuantities(slice, key !== 'serving_size');
  if (key !== 'calories') return quantities;
  return resolveCalorieQuantities(slice, quantities);
}

const PER_100_HEADER_PATTERN = /\b100\s*(?:g|ml)\b/;
const SERVING_COLUMN_PATTERN =
  /\b(?:(?:serving|portion)\b|serv\.?(?!\w))(?!\s+size\b)/;

/**
 * Which column is per 100 g/ml when the label prints both. Null when the
 * header does not say, so a one-column label is left alone.
 */
function per100ColumnIsFirst(text: string): boolean | null {
  const lower = text.toLowerCase();
  for (const line of lower.split(/\r?\n/)) {
    const per100 = line.search(PER_100_HEADER_PATTERN);
    const serving = line.search(SERVING_COLUMN_PATTERN);
    if (per100 >= 0 && serving >= 0) {
      return per100 < serving;
    }
  }
  const per100 = lower.search(PER_100_HEADER_PATTERN);
  const serving = lower.search(SERVING_COLUMN_PATTERN);
  if (per100 < 0 || serving < 0) return null;
  return per100 < serving;
}

function quantityMatchesExtraction(
  printed: PrintedQuantity,
  expected: number,
  expectedUnit: string | null,
  extraction: OnDeviceLabelExtraction
): boolean {
  if (!quantityMatches(printed, expected, expectedUnit)) return false;
  return (
    !printed.denominators ||
    printed.denominators.every((denom) =>
      denominatorMatchesExtractionBasis(denom, extraction)
    )
  );
}

/**
 * True when every macro the model returned is the number printed beside that
 * nutrient, and every one of them comes from the same column. A per-serving
 * size, and any optional nutrient the model filled in, must be printed too.
 * With no text read there is nothing to check, so the server scan takes over.
 */
export function isGroundedInLabelText(r: OnDeviceLabelExtraction): boolean {
  const text = r.ocr_text?.trim();
  if (!text) return false;
  if (
    !r.values_are_per_100 &&
    typeof r.serving_size === 'number' &&
    r.serving_size > 0
  ) {
    const servingTargetUnit = resolveTargetUnit('serving_size', r.serving_unit);
    if (
      !quantitiesBeside(text, 'serving_size').some((q) =>
        quantityMatches(q, r.serving_size!, servingTargetUnit)
      )
    ) {
      return false;
    }
  }
  const per100First = per100ColumnIsFirst(text);
  const nutrientFields: [string, number | null][] = [
    ['calories', r.calories],
    ['protein', r.protein],
    ['carbs', r.carbs],
    ['fat', r.fat],
    ['fiber', r.fiber],
    ['saturated_fat', r.saturated_fat],
    ['trans_fat', r.trans_fat],
    ['sodium', r.sodium],
    ['sugars', r.sugars],
    ['cholesterol', r.cholesterol],
    ['potassium', r.potassium],
    ['calcium', r.calcium],
    ['iron', r.iron],
  ];
  const columnIndexSets: number[][] = [];
  for (const [key, value] of nutrientFields) {
    if (value === null) continue;
    const targetUnit = resolveTargetUnit(key);
    const quantities = quantitiesBeside(text, key);
    if (quantities.length === 0) return false;
    if (per100First !== null && quantities.length >= 2) {
      const index = r.values_are_per_100 === per100First ? 0 : 1;
      if (!quantityMatchesExtraction(quantities[index], value, targetUnit, r)) {
        return false;
      }
    } else {
      const matchedIndexes: number[] = [];
      for (let i = 0; i < quantities.length; i += 1) {
        if (quantityMatchesExtraction(quantities[i], value, targetUnit, r)) {
          matchedIndexes.push(i);
        }
      }
      if (matchedIndexes.length === 0) return false;
      if (quantities.length >= 2) columnIndexSets.push(matchedIndexes);
    }
  }
  return (
    columnIndexSets.length === 0 ||
    columnIndexSets[0].some((col) =>
      columnIndexSets.every((set) => set.includes(col))
    )
  );
}

/** A volume in ml, however its unit is spelled; null when it is not one. */
function volumeInMl(size: number, unit: string): number | null {
  const [amount, name] = labelServingInMl(size, unit);
  return foodVolumeToMl(amount, name);
}

/**
 * Whether the label's text prints a serving of this volume, in any spelling of
 * the unit ("250 ml", "250 milliliters", "25 cl").
 */
function printsServing(text: string, size: number, unit: string): boolean {
  const wanted = volumeInMl(size, unit);
  if (wanted === null) return false;
  // The unit is a word, or "fl oz" / "fl. oz".
  const printed = /(?<![\d.,])(\d+(?:[.,]\d+)?)\s*([a-z]+(?:\.?\s*oz)?)/gi;
  for (const [, amount = '', name = ''] of text.matchAll(printed)) {
    const unit = name.replace('.', '');
    const ml = volumeInMl(Number(amount.replace(',', '.')), unit);
    if (ml !== null && Math.abs(ml - wanted) <= wanted * 0.005) return true;
  }
  return false;
}
export function toLabelScanResult(r: OnDeviceLabelExtraction): LabelScanResult {
  const rawUnit = (r.serving_unit ?? '').trim().toLowerCase();
  const normalizedUnit = normalizeUnitToken(rawUnit);
  // Per-100 labels: the printed numbers are for 100 of the unit.
  const per100 = r.values_are_per_100;
  const serving = {
    serving_size: per100 ? 100 : (r.serving_size ?? 0),
    serving_unit: per100
      ? VOLUME_UNITS.has(normalizedUnit)
        ? 'ml'
        : 'g'
      : rawUnit || 'g',
  };
  // The model is not asked for the strength or the caffeine; both are read from
  // the label's text.
  const text = r.ocr_text ?? '';
  const abvPercent = abvFromLabelText(text);
  // An unknown unit stays unknown for the calculations; the 'g' above is only
  // for display.
  const calcServing = {
    serving_size: serving.serving_size,
    serving_unit: per100 ? serving.serving_unit : rawUnit || null,
  };
  const alcohol = labelAlcoholGrams({
    ...calcServing,
    alcohol_g: null,
    abv_percent: abvPercent,
  });
  const caffeine = caffeineFromLabelText(text);
  if (per100 && caffeine.caffeine_mg !== null) {
    // The amount is for the printed serving, which is not the 100 returned.
    // Only one the label says is for the serving can be scaled; a bare amount
    // may be for the whole can.
    const volume =
      r.serving_size && rawUnit
        ? labelServingInMl(r.serving_size, rawUnit)
        : null;
    const printed = volume ? foodVolumeToMl(volume[0], volume[1]) : null;
    if (
      caffeineStatedPerServing(text) &&
      printed &&
      r.serving_size &&
      printsServing(text, r.serving_size, rawUnit) &&
      caffeine.caffeine_mg_per_100ml === null
    ) {
      caffeine.caffeine_mg_per_100ml =
        Math.round((caffeine.caffeine_mg / printed) * 1000) / 10;
    }
    caffeine.caffeine_mg = null;
  }
  return {
    name: r.name,
    brand: r.brand,
    ...serving,
    calories: r.calories ?? 0,
    protein: r.protein ?? 0,
    carbs: r.carbs ?? 0,
    fat: r.fat ?? 0,
    fiber: r.fiber,
    saturated_fat: r.saturated_fat,
    trans_fat: r.trans_fat,
    sodium: r.sodium,
    sugars: r.sugars,
    cholesterol: r.cholesterol,
    potassium: r.potassium,
    calcium: r.calcium,
    iron: r.iron,
    caffeine_mg: labelCaffeineMg({ ...caffeine, ...calcServing }),
    caffeine_mg_per_100ml: caffeine.caffeine_mg_per_100ml,
    water_ml: labelWaterMl({
      ...r,
      ...calcServing,
      water_ml: null,
      alcohol_g: alcohol,
    }),
    alcohol_g: alcohol,
    abv_percent: abvPercent,
    vitamin_a: null,
    vitamin_c: null,
  };
}

/**
 * Reads a nutrition label with the device's on-device model. Returns null
 * whenever the on-device path is unavailable, fails, or returns implausible
 * numbers; the caller then uses the server-side scan.
 */
export async function scanLabelOnDevice(
  base64Image: string
): Promise<LabelScanResult | null> {
  if (!useAppPreferencesStore.getState().onDeviceLabelScanEnabled) return null;
  if (!OnDeviceNutritionModule) return null;
  if ((await checkOnDeviceLabelScanStatus()) !== 'available') return null;
  try {
    const extraction = await OnDeviceNutritionModule.scanLabel(base64Image);
    if (!isGroundedInLabelText(extraction)) {
      addLog(
        '[Label Scan] On-device values not found in the label text; falling back',
        'INFO'
      );
      return null;
    }
    if (!isPlausibleLabel(extraction)) {
      addLog('[Label Scan] On-device result implausible; falling back', 'INFO');
      return null;
    }
    if (
      !extraction.values_are_per_100 &&
      !(
        typeof extraction.serving_size === 'number' &&
        extraction.serving_size > 0
      )
    ) {
      addLog(
        '[Label Scan] On-device result has no serving size; falling back',
        'INFO'
      );
      return null;
    }
    return toLabelScanResult(extraction);
  } catch (error) {
    addLog(
      `[Label Scan] On-device scan failed: ${error instanceof Error ? error.message : String(error)}`,
      'WARNING'
    );
    return null;
  }
}
