import type { DaySeries } from '../compare/analyze.ts';
import {
  COMPARE_METRIC_KEYS,
  COMPARE_METRICS,
  type CompareMetricDef,
  type CompareMetricKey,
} from '../compare/metrics.ts';
import {
  isShownByFeature,
  type FeatureKey,
} from '../features/optionalFeatures.ts';
import { energyFromKcal, type EnergyUnit } from './energyUnit.ts';
import { KG_PER_LB } from './exerciseLoad.ts';
import {
  evaluateFormula,
  isFormulaFunction,
  parseFormula,
  type FormulaNode,
} from './formula.ts';
import {
  exponentialMovingAverage,
  polynomialFit,
  trailingMean,
} from './smoothing.ts';
import { escapeSpreadsheetFormula } from './spreadsheetFormula.ts';
import { compareDays, daysBetween } from './timezone.ts';
import { weekStartOf } from './trainingConsistency.ts';

// Custom reports (#2275): a person's own saved chart. Which series it plots, how the
// days are grouped, and what a formula series is worked out from. The definition is
// stored by the server and everything below runs in the apps; the server never
// evaluates a formula.

/**
 * Metrics a report can plot beyond Compare's: the adaptive TDEE estimate, the raw scale
 * weight, more food nutrients, water, body measurements and blood pressure.
 */
export const CUSTOM_REPORT_EXTRA_METRIC_KEYS = [
  'expenditure',
  'weight',
  'fiber',
  'sugars',
  'sodium',
  'saturatedFat',
  'polyunsaturatedFat',
  'monounsaturatedFat',
  'transFat',
  'cholesterol',
  'potassium',
  'calcium',
  'iron',
  'vitaminA',
  'vitaminC',
  'water',
  'bodyFat',
  'waist',
  'neck',
  'hips',
  'muscleMass',
  'boneMass',
  'bodyWater',
  'bmr',
  'bloodGlucose',
  'bodyTemperature',
  'fastingHours',
  'stressLevel',
  'maxStressLevel',
  'bodyBatteryMax',
  'bodyBatteryMin',
  'bodyBatteryCharged',
  'bodyBatteryDrained',
  'floorsAscended',
  'readinessScore',
  'chronicTrainingLoad',
  'acuteTrainingLoad',
  'acwrRatio',
  'exerciseCalories',
  'exerciseDistance',
  'workoutCount',
  'elevationGain',
  'respirationRate',
  'deepSleepMinutes',
  'remSleepMinutes',
  'lightSleepMinutes',
  'awakeSleepMinutes',
  'sleepEfficiency',
  'sleepStress',
  'awakeCount',
  'restlessMoments',
  'spo2',
  'lowestSpo2',
  'medicationDoses',
  'medicationAdherence',
  'glp1DoseMg',
  'symptomSeverity',
  'peakSymptomSeverity',
  'symptomCount',
  'oralCareSessions',
  'brushingMinutes',
] as const;
export type CustomReportExtraMetricKey =
  (typeof CUSTOM_REPORT_EXTRA_METRIC_KEYS)[number];

export interface CustomReportExtraMetricDef {
  /** The unit a value is stored in. */
  unit: string;
  /** Which picker group it sits under (Compare's metric groups). */
  group: CompareMetricDef['group'];
  /** How days in a week/month bucket combine (defaults to `'mean'`). */
  rule?: CustomReportWeeklyRule;
}

/** Optional-feature ownership for extra metrics so disabled features leave the picker. */
export const CUSTOM_REPORT_EXTRA_METRIC_FEATURES: Partial<
  Record<CustomReportExtraMetricKey, FeatureKey>
> = {
  fastingHours: 'fasting',
  medicationDoses: 'medications',
  medicationAdherence: 'medications',
  glp1DoseMg: 'medications',
  symptomSeverity: 'symptoms',
  peakSymptomSeverity: 'symptoms',
  symptomCount: 'symptoms',
  oralCareSessions: 'oralCare',
  brushingMinutes: 'oralCare',
};

export function isCustomReportMetricShown(
  key: CustomReportExtraMetricKey,
  isShown: (feature: FeatureKey) => boolean
): boolean {
  return isShownByFeature(CUSTOM_REPORT_EXTRA_METRIC_FEATURES[key], isShown);
}

export const CUSTOM_REPORT_EXTRA_METRICS: Record<
  CustomReportExtraMetricKey,
  CustomReportExtraMetricDef
> = {
  expenditure: { unit: 'kcal', group: 'body' },
  weight: { unit: 'kg', group: 'body' },
  fiber: { unit: 'g', group: 'food' },
  sugars: { unit: 'g', group: 'food' },
  sodium: { unit: 'mg', group: 'food' },
  saturatedFat: { unit: 'g', group: 'food' },
  polyunsaturatedFat: { unit: 'g', group: 'food' },
  monounsaturatedFat: { unit: 'g', group: 'food' },
  transFat: { unit: 'g', group: 'food' },
  cholesterol: { unit: 'mg', group: 'food' },
  potassium: { unit: 'mg', group: 'food' },
  calcium: { unit: 'mg', group: 'food' },
  iron: { unit: 'mg', group: 'food' },
  vitaminA: { unit: 'µg', group: 'food' },
  vitaminC: { unit: 'mg', group: 'food' },
  water: { unit: 'ml', group: 'food' },
  bodyFat: { unit: '%', group: 'body' },
  waist: { unit: 'cm', group: 'body' },
  neck: { unit: 'cm', group: 'body' },
  hips: { unit: 'cm', group: 'body' },
  muscleMass: { unit: 'kg', group: 'body' },
  boneMass: { unit: 'kg', group: 'body' },
  bodyWater: { unit: '%', group: 'body' },
  bmr: { unit: 'kcal', group: 'body' },
  bloodGlucose: { unit: 'mg/dL', group: 'body' },
  bodyTemperature: { unit: '°C', group: 'body' },
  fastingHours: { unit: 'h', group: 'food', rule: 'sum' },
  stressLevel: { unit: 'score', group: 'feelings' },
  maxStressLevel: { unit: 'score', group: 'feelings' },
  bodyBatteryMax: { unit: 'score', group: 'body' },
  bodyBatteryMin: { unit: 'score', group: 'body' },
  bodyBatteryCharged: { unit: 'score', group: 'body', rule: 'sum' },
  bodyBatteryDrained: { unit: 'score', group: 'body', rule: 'sum' },
  floorsAscended: { unit: 'floors', group: 'body', rule: 'sum' },
  readinessScore: { unit: 'score', group: 'training' },
  chronicTrainingLoad: { unit: 'points', group: 'training' },
  acuteTrainingLoad: { unit: 'points', group: 'training' },
  acwrRatio: { unit: 'ratio', group: 'training' },
  exerciseCalories: { unit: 'kcal', group: 'training', rule: 'sum' },
  exerciseDistance: { unit: 'km', group: 'training', rule: 'sum' },
  workoutCount: { unit: 'workouts', group: 'training', rule: 'sum' },
  elevationGain: { unit: 'm', group: 'training', rule: 'sum' },
  respirationRate: { unit: 'brpm', group: 'sleep' },
  deepSleepMinutes: { unit: 'min', group: 'sleep', rule: 'sum' },
  remSleepMinutes: { unit: 'min', group: 'sleep', rule: 'sum' },
  lightSleepMinutes: { unit: 'min', group: 'sleep', rule: 'sum' },
  awakeSleepMinutes: { unit: 'min', group: 'sleep', rule: 'sum' },
  sleepEfficiency: { unit: '%', group: 'sleep' },
  sleepStress: { unit: 'score', group: 'sleep' },
  awakeCount: { unit: 'count', group: 'sleep' },
  restlessMoments: { unit: 'count', group: 'sleep' },
  spo2: { unit: '%', group: 'sleep' },
  lowestSpo2: { unit: '%', group: 'sleep' },
  medicationDoses: { unit: 'doses', group: 'body', rule: 'sum' },
  medicationAdherence: { unit: '%', group: 'body' },
  glp1DoseMg: { unit: 'mg', group: 'body', rule: 'sum' },
  symptomSeverity: { unit: 'severity', group: 'feelings' },
  peakSymptomSeverity: { unit: 'severity', group: 'feelings' },
  symptomCount: { unit: 'episodes', group: 'feelings', rule: 'sum' },
  oralCareSessions: { unit: 'sessions', group: 'body', rule: 'sum' },
  brushingMinutes: { unit: 'min', group: 'body', rule: 'sum' },
};

export function isCustomReportExtraMetric(
  key: CustomReportMetricKey
): key is CustomReportExtraMetricKey {
  return (CUSTOM_REPORT_EXTRA_METRIC_KEYS as readonly string[]).includes(key);
}

export const CUSTOM_REPORT_METRIC_KEYS = [
  ...COMPARE_METRIC_KEYS,
  ...CUSTOM_REPORT_EXTRA_METRIC_KEYS,
] as const;
export type CustomReportMetricKey = (typeof CUSTOM_REPORT_METRIC_KEYS)[number];

export function isCustomReportMetricKey(
  value: unknown
): value is CustomReportMetricKey {
  return (CUSTOM_REPORT_METRIC_KEYS as readonly unknown[]).includes(value);
}

export const CUSTOM_REPORT_BUCKETS = ['day', 'week', 'month'] as const;
export type CustomReportBucket = (typeof CUSTOM_REPORT_BUCKETS)[number];

export const CUSTOM_REPORT_CHART_TYPES = [
  'line',
  'smooth',
  'step',
  'bar',
  'area',
  'scatter',
] as const;
export type CustomReportChartType = (typeof CUSTOM_REPORT_CHART_TYPES)[number];

/** Other Report tabs where a saved custom report can be pinned. */
export const CUSTOM_REPORT_PLACEMENTS = [
  'nutrition',
  'measurements',
  'heartRate',
  'fasting',
  'oralCare',
  'exercise',
  'sleep',
  'stress',
  'medications',
  'symptoms',
] as const;
export type CustomReportPlacement = (typeof CUSTOM_REPORT_PLACEMENTS)[number];

/** Per-series smoothing: none, a trailing average, an exponential average, or a polynomial curve fit. */
export const CUSTOM_REPORT_SMOOTHING = [
  'none',
  'sma',
  'ema',
  'polynomial',
] as const;
export type CustomReportSmoothing = (typeof CUSTOM_REPORT_SMOOTHING)[number];

export const CUSTOM_REPORT_MAX_SERIES = 6;
/** Distinct metrics one report may read, plotted directly or named inside its formulas. */
export const CUSTOM_REPORT_MAX_METRICS = 12;
export const CUSTOM_REPORT_MAX_REPORTS = 50;
/** Medications whose start, dose changes and last dose one report may mark. */
export const CUSTOM_REPORT_MAX_MEDICATIONS = 6;
export const CUSTOM_REPORT_COLOR_COUNT = 8;
/** What a series is called inside a formula: lower case, so it never collides with a function name. */
export const CUSTOM_REPORT_SERIES_ID_PATTERN = /^[a-z][a-z0-9_]{0,23}$/;
/** Default points an `sma` series averages over, and the weight an `ema` series gives the newest point. */
export const CUSTOM_REPORT_SMOOTHING_WINDOW = 7;
export const CUSTOM_REPORT_MIN_SMA_WINDOW = 2;
export const CUSTOM_REPORT_MAX_SMA_WINDOW = 90;
export const CUSTOM_REPORT_SMOOTHING_ALPHA = 0.25;
export const CUSTOM_REPORT_DEFAULT_POLY_ORDER = 2;
export const CUSTOM_REPORT_MIN_POLY_ORDER = 2;
export const CUSTOM_REPORT_MAX_POLY_ORDER = 5;

/** What a metric is called inside a formula: `restingHeartRate` is `resting_heart_rate`. */
export function customReportFormulaName(key: CustomReportMetricKey): string {
  return key.replace(/([A-Z])/g, '_$1').toLowerCase();
}

const METRIC_BY_FORMULA_NAME: ReadonlyMap<string, CustomReportMetricKey> =
  new Map(
    CUSTOM_REPORT_METRIC_KEYS.map((key) => [customReportFormulaName(key), key])
  );

/**
 * Everything a formula in this report may name: the report's own metric series, and any
 * metric by its formula name, so a formula does not need the metric added as a series.
 */
export function customReportFormulaVariables(
  config: CustomReportConfigDef
): Set<string> {
  const names = new Set(METRIC_BY_FORMULA_NAME.keys());
  for (const series of config.series) {
    if (series.source.kind !== 'formula') names.add(series.id);
  }
  return names;
}

/** The metrics formulas name directly: those that are not the name of a metric series. */
function directFormulaMetrics(
  config: CustomReportConfigDef
): Map<string, CustomReportMetricKey> {
  const own = new Set(
    config.series.filter((s) => s.source.kind !== 'formula').map((s) => s.id)
  );
  const allowed = customReportFormulaVariables(config);
  const out = new Map<string, CustomReportMetricKey>();
  for (const series of config.series) {
    if (series.source.kind !== 'formula') continue;
    const parsed = parseFormula(series.source.expression, allowed);
    if (!parsed.ok) continue;
    for (const name of parsed.variables) {
      const metric = METRIC_BY_FORMULA_NAME.get(name);
      if (metric && !own.has(name)) out.set(name, metric);
    }
  }
  return out;
}

/** The person's own measurement categories a report plots. */
export function customReportCategoriesUsed(
  config: CustomReportConfigDef
): string[] {
  return [
    ...new Set(
      config.series.flatMap((s) =>
        s.source.kind === 'category' ? [s.source.categoryId] : []
      )
    ),
  ];
}

/** Every metric a report needs data for: what it plots and what its formulas name. */
export function customReportMetricsUsed(
  config: CustomReportConfigDef
): CustomReportMetricKey[] {
  const keys = new Set<CustomReportMetricKey>();
  for (const series of config.series) {
    if (series.source.kind === 'metric') keys.add(series.source.metric);
  }
  for (const metric of directFormulaMetrics(config).values()) keys.add(metric);
  return [...keys];
}

/** What a plotted line reads: a built-in metric, or one of the person's own categories. */
export type CustomReportDataSource =
  | { kind: 'metric'; metric: CustomReportMetricKey }
  | { kind: 'category'; categoryId: string };

/** One value for a picker that lists metrics and the person's own categories together. */
export type CustomReportSourceKey =
  CustomReportMetricKey | `category:${string}`;

const CATEGORY_KEY_PREFIX = 'category:';

export function customReportSourceKey(
  source: CustomReportDataSource
): CustomReportSourceKey {
  return source.kind === 'metric'
    ? source.metric
    : `category:${source.categoryId}`;
}

export function customReportSourceOf(
  key: CustomReportSourceKey
): CustomReportDataSource {
  return isCustomReportMetricKey(key)
    ? { kind: 'metric', metric: key }
    : { kind: 'category', categoryId: key.slice(CATEGORY_KEY_PREFIX.length) };
}

/**
 * Units the web's check-in form saves converted to kg or cm while the app saves the
 * number as typed, so a stored value does not say which it is.
 */
const AMBIGUOUS_CATEGORY_UNITS = new Set(['lbs', 'st_lbs', 'inches', 'ft_in']);

/** Whether a custom category's values can be drawn: numbers, in a unit that is certain. */
export function isCustomReportCategory(category: {
  data_type?: string | null;
  measurement_type: string;
}): boolean {
  return (
    (category.data_type ?? 'numeric') === 'numeric' &&
    !AMBIGUOUS_CATEGORY_UNITS.has(category.measurement_type.toLowerCase())
  );
}

/**
 * The formula name for a series of a custom category, from what the category is called.
 * Never the name of a function or a built-in metric, so adding the series cannot change
 * what an existing formula reads.
 */
export function customReportCategorySeriesId(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^[^a-z]+/, '')
    .slice(0, 24)
    .replace(/_+$/, '');
  if (!slug) return 'measurement';
  return isFormulaFunction(slug) || METRIC_BY_FORMULA_NAME.has(slug)
    ? `${slug.slice(0, 17)}_custom`
    : slug;
}

/** A custom category's daily values and the unit they are recorded in. */
export interface CustomReportCategoryData {
  unit: string;
  days: DaySeries;
}

/** The shape of a report definition as the calculations here read it. */
export interface CustomReportSeriesDef {
  id: string;
  label: string;
  source: CustomReportDataSource | { kind: 'formula'; expression: string };
  axis: 'left' | 'right';
  chart: CustomReportChartType;
  color: number;
  smoothing: CustomReportSmoothing;
  /** Number of points averaged when `smoothing === 'sma'` (defaults to 7). */
  smoothingWindow?: number;
  /** Polynomial degree when `smoothing === 'polynomial'` (defaults to 2). */
  polyOrder?: number;
  /** Explicitly show or hide data point markers on line/area series. */
  showMarkers?: boolean;
  /** Draws a straight line fitted through the series' points. */
  trend?: boolean;
}

export interface CustomReportConfigDef {
  version: 1;
  bucket: CustomReportBucket;
  series: CustomReportSeriesDef[];
  placements?: CustomReportPlacement[];
  medicationIds?: string[];
}

export type CustomReportWeeklyRule = 'sum' | 'mean' | 'daysYes';

export interface CustomReportMetricMeta {
  key: CustomReportMetricKey;
  /** The unit a value is stored in; see `customReportUnitLabel` for what is shown. */
  unit: string;
  /** How the days of a week or month are combined into one value. */
  rule: CustomReportWeeklyRule;
}

export function customReportMetricMeta(
  key: CustomReportMetricKey
): CustomReportMetricMeta {
  if (isCustomReportExtraMetric(key)) {
    const def = CUSTOM_REPORT_EXTRA_METRICS[key];
    return { key, unit: def.unit, rule: def.rule ?? 'mean' };
  }
  const def = COMPARE_METRICS[key as CompareMetricKey];
  // A metric Compare has no weekly form for (a 7-day count) is averaged.
  return { key, unit: def.unit, rule: def.weekly ?? 'mean' };
}

export interface CustomReportDisplayUnits {
  energyUnit: EnergyUnit;
  /** Stones and pounds are charted in pounds. */
  weightUnit: 'kg' | 'lbs';
}

/**
 * A stored value in the figures the person sees, which is also what a formula works on:
 * mood on 1-10, energy in their energy unit, weights in their weight unit.
 */
export function customReportDisplayValue(
  key: CustomReportMetricKey,
  value: number,
  units: CustomReportDisplayUnits
): number {
  if (key === 'mood') return value / 10;
  const { unit } = customReportMetricMeta(key);
  if (unit === 'kcal') return energyFromKcal(value, units.energyUnit);
  if (unit === 'kg')
    return units.weightUnit === 'lbs' ? value / KG_PER_LB : value;
  return value;
}

/** The unit text for a metric as displayed (kcal or kJ, kg or lbs, 1-10 for mood, days for a bucketed yes/no, otherwise as stored). */
export function customReportUnitLabel(
  key: CustomReportMetricKey,
  units: CustomReportDisplayUnits,
  bucket: CustomReportBucket = 'day'
): string {
  if (key === 'mood') return '1-10';
  // A week or month of meditation counts the days meditated, not a yes or no.
  if (key === 'meditated' && bucket !== 'day') return 'days';
  const { unit } = customReportMetricMeta(key);
  if (unit === 'kcal') return units.energyUnit;
  if (unit === 'kg') return units.weightUnit;
  return unit;
}

/** The unit text of one series: a category's own unit as recorded, none for a formula. */
export function customReportSeriesUnit(
  series: Pick<CustomReportSeriesDef, 'source'>,
  units: CustomReportDisplayUnits,
  bucket: CustomReportBucket,
  categories: Readonly<Record<string, CustomReportCategoryData>> = {}
): string {
  const { source } = series;
  if (source.kind === 'metric')
    return customReportUnitLabel(source.metric, units, bucket);
  if (source.kind === 'category')
    return categories[source.categoryId]?.unit ?? '';
  return '';
}

/** First day of the bucket a day belongs to: itself, its week's first day, or the 1st of its month. */
export function bucketStartOf(
  day: string,
  bucket: CustomReportBucket,
  firstDayOfWeek: number
): string {
  if (bucket === 'day') return day;
  if (bucket === 'week') return weekStartOf(day, firstDayOfWeek);
  return `${day.slice(0, 7)}-01`;
}

/**
 * Where a dated mark goes on a report's axis, which has a point per bucket: its own day,
 * or the last bucket's day when it falls inside that bucket. Null outside the drawn data.
 */
export function customReportMarkDay(
  day: string,
  rows: readonly { date: string }[],
  bucket: CustomReportBucket,
  firstDayOfWeek: number
): string | null {
  const first = rows[0]?.date;
  const last = rows[rows.length - 1]?.date;
  if (first === undefined || last === undefined || day < first) return null;
  if (day <= last) return day;
  return bucketStartOf(day, bucket, firstDayOfWeek) === last ? last : null;
}

function combine(
  values: readonly number[],
  rule: CustomReportWeeklyRule
): number {
  if (rule === 'sum') return values.reduce((a, b) => a + b, 0);
  if (rule === 'daysYes') return values.filter((v) => v > 0).length;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/**
 * One metric's days grouped into buckets, in the figures the person sees. A bucket with
 * no day that has a value is absent. Days are combined by the metric's own rule: minutes
 * and volume add up, a rate or a level is averaged, a yes/no counts its yes days.
 */
export function bucketMetricSeries(
  key: CustomReportMetricKey,
  daily: DaySeries,
  bucket: CustomReportBucket,
  firstDayOfWeek: number,
  units: CustomReportDisplayUnits
): Map<string, number> {
  return bucketDays(
    daily,
    bucket,
    firstDayOfWeek,
    customReportMetricMeta(key).rule,
    (value) => customReportDisplayValue(key, value, units)
  );
}

function bucketDays(
  daily: DaySeries,
  bucket: CustomReportBucket,
  firstDayOfWeek: number,
  rule: CustomReportWeeklyRule,
  display: (value: number) => number
): Map<string, number> {
  const grouped = new Map<string, number[]>();
  for (const day of Object.keys(daily).sort(compareDays)) {
    const raw = daily[day];
    if (raw === undefined || !Number.isFinite(raw)) continue;
    const start = bucketStartOf(day, bucket, firstDayOfWeek);
    const list = grouped.get(start) ?? [];
    list.push(display(raw));
    grouped.set(start, list);
  }
  const out = new Map<string, number>();
  for (const [start, list] of grouped) out.set(start, combine(list, rule));
  return out;
}

export interface CustomReportRow {
  /** First day of the bucket. */
  date: string;
  /** Value of each series by id; null where the series has nothing for the bucket. */
  values: Record<string, number | null>;
}

function smoothPresent(
  rows: CustomReportRow[],
  series: CustomReportSeriesDef,
  bucket: CustomReportBucket
): void {
  if (series.smoothing === 'none') return;
  const first = rows[0]?.date;
  if (first === undefined) return;
  const present: number[] = [];
  const xs: number[] = [];
  const at: number[] = [];
  rows.forEach((row, i) => {
    const value = row.values[series.id];
    if (value !== null && value !== undefined && Number.isFinite(value)) {
      present.push(value);
      xs.push(bucketPosition(first, row.date, bucket));
      at.push(i);
    }
  });
  let smoothed: number[];
  if (series.smoothing === 'sma') {
    smoothed = trailingMean(
      present,
      series.smoothingWindow ?? CUSTOM_REPORT_SMOOTHING_WINDOW
    );
  } else if (series.smoothing === 'polynomial') {
    smoothed = polynomialFit(
      xs,
      present,
      series.polyOrder ?? CUSTOM_REPORT_DEFAULT_POLY_ORDER
    );
  } else {
    smoothed = exponentialMovingAverage(present, CUSTOM_REPORT_SMOOTHING_ALPHA);
  }
  at.forEach((rowIndex, i) => {
    rows[rowIndex]!.values[series.id] = smoothed[i]!;
  });
}

/**
 * The report's table: one row per bucket that any metric series has a value in.
 *
 * A formula is worked out per bucket from the buckets' own values, not from daily
 * results that are then combined. So a weekly `protein / weight` is the week's protein
 * over the week's weight; averaging seven daily ratios instead would weight a light
 * logging day the same as a full one and give a different, wrong answer.
 */
export function buildCustomReportRows(
  config: CustomReportConfigDef,
  daily: Partial<Record<CustomReportMetricKey, DaySeries>>,
  options: {
    firstDayOfWeek: number;
    units: CustomReportDisplayUnits;
    /** Daily values of the person's own categories, by category id. */
    categories?: Readonly<Record<string, CustomReportCategoryData>>;
  }
): CustomReportRow[] {
  const dataSeries = config.series.filter(
    (s): s is CustomReportSeriesDef & { source: CustomReportDataSource } =>
      s.source.kind !== 'formula'
  );
  const bucketed = new Map<string, Map<string, number>>();
  for (const { id, source } of dataSeries) {
    bucketed.set(
      id,
      source.kind === 'metric'
        ? bucketMetricSeries(
            source.metric,
            daily[source.metric] ?? {},
            config.bucket,
            options.firstDayOfWeek,
            options.units
          )
        : // Whether a person's own numbers add up is unknown, so they are averaged.
          bucketDays(
            options.categories?.[source.categoryId]?.days ?? {},
            config.bucket,
            options.firstDayOfWeek,
            'mean',
            (value) => value
          )
    );
  }

  // Metrics a formula names without a series of their own, bucketed the same way.
  const direct = new Map<string, Map<string, number>>();
  for (const [name, metric] of directFormulaMetrics(config)) {
    direct.set(
      name,
      bucketMetricSeries(
        metric,
        daily[metric] ?? {},
        config.bucket,
        options.firstDayOfWeek,
        options.units
      )
    );
  }

  const starts = new Set<string>();
  for (const map of [...bucketed.values(), ...direct.values()])
    for (const start of map.keys()) starts.add(start);
  const dates = [...starts].sort(compareDays);

  const allowed = customReportFormulaVariables(config);
  const formulas = new Map<string, FormulaNode | null>();
  for (const series of config.series) {
    if (series.source.kind !== 'formula') continue;
    const parsed = parseFormula(series.source.expression, allowed);
    formulas.set(series.id, parsed.ok ? parsed.ast : null);
  }

  const rows: CustomReportRow[] = dates.map((date) => {
    const metricValues: Record<string, number | null> = {};
    for (const series of dataSeries) {
      metricValues[series.id] = bucketed.get(series.id)?.get(date) ?? null;
    }
    const variables = { ...metricValues };
    for (const [name, map] of direct) variables[name] = map.get(date) ?? null;
    const values = { ...metricValues };
    for (const series of config.series) {
      if (series.source.kind !== 'formula') continue;
      const ast = formulas.get(series.id);
      values[series.id] = ast ? evaluateFormula(ast, variables) : null;
    }
    return { date, values };
  });

  for (const series of config.series)
    smoothPresent(rows, series, config.bucket);
  return rows;
}

function csvCell(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** A text cell a person wrote (a series name), kept inert by the shared spreadsheet rule. Numbers never go through here. */
function csvText(value: string): string {
  return csvCell(escapeSpreadsheetFormula(value));
}

/** The report's table as CSV: a `date` column then one column per series, empty where there is no value. */
export function customReportToCsv(
  config: CustomReportConfigDef,
  rows: readonly CustomReportRow[]
): string {
  const header = ['date', ...config.series.map((s) => csvText(s.label))].join(
    ','
  );
  const lines = rows.map((row) =>
    [
      row.date,
      ...config.series.map((s) => {
        const value = row.values[s.id];
        return value === null || value === undefined
          ? ''
          : String(Math.round(value * 10000) / 10000);
      }),
    ].join(',')
  );
  return [header, ...lines].join('\n') + '\n';
}

/** The unbucketed daily values behind a report, one row per day, in the figures the person sees. */
export function customReportDailyToCsv(
  metrics: readonly CustomReportMetricKey[],
  daily: Partial<Record<CustomReportMetricKey, DaySeries>>,
  units: CustomReportDisplayUnits,
  categories: readonly (CustomReportCategoryData & { label: string })[] = []
): string {
  const days = new Set<string>();
  for (const key of metrics)
    for (const day of Object.keys(daily[key] ?? {})) days.add(day);
  for (const category of categories)
    for (const day of Object.keys(category.days)) days.add(day);
  const header = [
    'date',
    ...metrics.map((key) =>
      csvCell(`${key} (${customReportUnitLabel(key, units)})`)
    ),
    ...categories.map(({ label, unit }) =>
      csvText(unit ? `${label} (${unit})` : label)
    ),
  ].join(',');
  const lines = [...days].sort(compareDays).map((day) =>
    [
      day,
      ...metrics.map((key) => {
        const raw = daily[key]?.[day];
        return raw === undefined || !Number.isFinite(raw)
          ? ''
          : String(
              Math.round(customReportDisplayValue(key, raw, units) * 10000) /
                10000
            );
      }),
      ...categories.map((category) => {
        const raw = category.days[day];
        return raw === undefined || !Number.isFinite(raw)
          ? ''
          : String(Math.round(raw * 10000) / 10000);
      }),
    ].join(',')
  );
  return [header, ...lines].join('\n') + '\n';
}

/** What a series shows over the buckets that have a value, for the summary under the chart. */
export interface CustomReportSeriesStats {
  count: number;
  mean: number;
  min: number;
  max: number;
  first: number;
  last: number;
  /** `last - first`. */
  change: number;
}

export function customReportSeriesStats(
  rows: readonly CustomReportRow[],
  id: string
): CustomReportSeriesStats | null {
  const values: number[] = [];
  for (const row of rows) {
    const value = row.values[id];
    if (value !== null && value !== undefined && Number.isFinite(value)) {
      values.push(value);
    }
  }
  if (values.length === 0) return null;
  const first = values[0]!;
  const last = values[values.length - 1]!;
  return {
    count: values.length,
    mean: values.reduce((a, b) => a + b, 0) / values.length,
    min: Math.min(...values),
    max: Math.max(...values),
    first,
    last,
    change: last - first,
  };
}

/** Points a straight line needs before it says anything. */
export const CUSTOM_REPORT_MIN_TREND_POINTS = 3;

export interface CustomReportTrend {
  /** The change per bucket (per day, week or month, as the report groups). */
  slopePerBucket: number;
  /** The fitted value on each row's date; null where the series has no value. */
  fitted: Record<string, number | null>;
}

/** How many buckets after `first` a bucket starting on `date` sits: whole for days and months, in sevenths for weeks. */
function bucketPosition(
  first: string,
  date: string,
  bucket: CustomReportBucket
): number {
  if (bucket === 'day') return daysBetween(first, date);
  if (bucket === 'week') return daysBetween(first, date) / 7;
  return (
    (Number(date.slice(0, 4)) - Number(first.slice(0, 4))) * 12 +
    (Number(date.slice(5, 7)) - Number(first.slice(5, 7)))
  );
}

/**
 * A least-squares straight line through a series, placed by where each bucket sits in
 * time, so a calendar bucket with no data at all does not squeeze the points together and
 * the slope is the true change per day, week or month. Null with fewer than three points.
 */
export function customReportTrend(
  rows: readonly CustomReportRow[],
  id: string,
  bucket: CustomReportBucket = 'day'
): CustomReportTrend | null {
  const first = rows[0]?.date;
  if (first === undefined) return null;
  const xs: number[] = [];
  const ys: number[] = [];
  const xByDate = new Map<string, number>();
  for (const row of rows) {
    const value = row.values[id];
    if (value !== null && value !== undefined && Number.isFinite(value)) {
      const x = bucketPosition(first, row.date, bucket);
      xs.push(x);
      ys.push(value);
      xByDate.set(row.date, x);
    }
  }
  const n = xs.length;
  if (n < CUSTOM_REPORT_MIN_TREND_POINTS) return null;
  const meanX = xs.reduce((a, b) => a + b, 0) / n;
  const meanY = ys.reduce((a, b) => a + b, 0) / n;
  let covariance = 0;
  let variance = 0;
  for (let i = 0; i < n; i++) {
    covariance += (xs[i]! - meanX) * (ys[i]! - meanY);
    variance += (xs[i]! - meanX) ** 2;
  }
  if (variance === 0) return null;
  const slope = covariance / variance;
  const intercept = meanY - slope * meanX;
  const fitted: Record<string, number | null> = {};
  for (const row of rows) {
    const x = xByDate.get(row.date);
    fitted[row.date] = x === undefined ? null : intercept + slope * x;
  }
  return { slopePerBucket: slope, fitted };
}
