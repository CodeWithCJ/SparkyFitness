import type { TFunction } from 'i18next';
import {
  COMPARE_METRICS,
  CUSTOM_REPORT_EXTRA_METRICS,
  CUSTOM_REPORT_METRIC_KEYS,
  customReportFormulaName,
  customReportSeriesUnit,
  isCustomReportExtraMetric,
  isCustomReportMetricShown,
  isCompareMetricShown,
  type CompareMetricDef,
  type CompareMetricKey,
  type CustomReportCategoryData,
  type CustomReportConfig,
  type CustomReportDisplayUnits,
  type CustomReportExtraMetricKey,
  type CustomReportMetricKey,
  type CustomReportSourceKey,
  type FeatureKey,
} from '@workspace/shared';
import type { Translator } from '@/pages/Reports/Compare/compareCopy';
import { healthMetricUnitLabel } from '@/utils/healthMetricLabels';
import {
  COMPARE_GROUP_LABELS,
  COMPARE_METRIC_LABELS,
} from '@/pages/Reports/Compare/compareMetricLabels';

// A report plots the metrics Compare knows, named the same way, plus some of its own.

type MetricGroup = CompareMetricDef['group'];

function isCompareKey(key: CustomReportMetricKey): key is CompareMetricKey {
  return key in COMPARE_METRICS;
}

const EXTRA_METRIC_LABELS: Record<
  CustomReportExtraMetricKey,
  (t: Translator) => string
> = {
  expenditure: (t) =>
    t('reports.custom.metrics.expenditure', {
      defaultValue: 'Estimated expenditure',
    }),
  weight: (t) => t('reports.custom.metrics.weight', { defaultValue: 'Weight' }),
  fiber: (t) => t('reports.custom.metrics.fiber', { defaultValue: 'Fibre' }),
  sugars: (t) => t('reports.custom.metrics.sugars', { defaultValue: 'Sugars' }),
  sodium: (t) => t('reports.custom.metrics.sodium', { defaultValue: 'Sodium' }),
  saturatedFat: (t) =>
    t('reports.custom.metrics.saturatedFat', {
      defaultValue: 'Saturated fat',
    }),
  polyunsaturatedFat: (t) =>
    t('nutrition.polyunsaturatedFat', {
      defaultValue: 'Polyunsaturated Fat',
    }),
  monounsaturatedFat: (t) =>
    t('nutrition.monounsaturatedFat', {
      defaultValue: 'Monounsaturated Fat',
    }),
  transFat: (t) =>
    t('nutrition.transFat', {
      defaultValue: 'Trans Fat',
    }),
  cholesterol: (t) =>
    t('reports.custom.metrics.cholesterol', { defaultValue: 'Cholesterol' }),
  potassium: (t) =>
    t('reports.custom.metrics.potassium', { defaultValue: 'Potassium' }),
  calcium: (t) =>
    t('reports.custom.metrics.calcium', { defaultValue: 'Calcium' }),
  iron: (t) => t('reports.custom.metrics.iron', { defaultValue: 'Iron' }),
  vitaminA: (t) => t('nutrition.vitaminA', { defaultValue: 'Vitamin A' }),
  vitaminC: (t) => t('nutrition.vitaminC', { defaultValue: 'Vitamin C' }),
  water: (t) =>
    t('reports.custom.metrics.water', { defaultValue: 'Water drunk' }),
  bodyFat: (t) =>
    t('reports.custom.metrics.bodyFat', { defaultValue: 'Body fat' }),
  waist: (t) => t('reports.custom.metrics.waist', { defaultValue: 'Waist' }),
  neck: (t) => t('reports.custom.metrics.neck', { defaultValue: 'Neck' }),
  hips: (t) => t('reports.custom.metrics.hips', { defaultValue: 'Hips' }),
  muscleMass: (t) => t('checkIn.muscleMass', { defaultValue: 'Muscle Mass' }),
  boneMass: (t) => t('checkIn.boneMass', { defaultValue: 'Bone Mass' }),
  bodyWater: (t) =>
    t('reports.custom.metrics.bodyWater', { defaultValue: 'Body water' }),
  bmr: (t) => t('reports.custom.metrics.bmr', { defaultValue: 'BMR' }),
  bloodGlucose: (t) =>
    t('reports.custom.metrics.bloodGlucose', {
      defaultValue: 'Blood glucose',
    }),
  bodyTemperature: (t) =>
    t('reports.custom.metrics.bodyTemperature', {
      defaultValue: 'Body temperature',
    }),
  fastingHours: (t) =>
    t('reports.custom.metrics.fastingHours', {
      defaultValue: 'Fasting duration',
    }),
  stressLevel: (t) =>
    t('checkIn.stressLevel', {
      defaultValue: 'Stress Level',
    }),
  maxStressLevel: (t) =>
    t('reports.custom.metrics.maxStressLevel', {
      defaultValue: 'Peak stress level',
    }),
  bodyBatteryMax: (t) =>
    t('reports.custom.metrics.bodyBatteryMax', {
      defaultValue: 'Body battery (peak)',
    }),
  bodyBatteryMin: (t) =>
    t('reports.custom.metrics.bodyBatteryMin', {
      defaultValue: 'Body battery (lowest)',
    }),
  bodyBatteryCharged: (t) =>
    t('reports.custom.metrics.bodyBatteryCharged', {
      defaultValue: 'Body battery charged',
    }),
  bodyBatteryDrained: (t) =>
    t('reports.custom.metrics.bodyBatteryDrained', {
      defaultValue: 'Body battery drained',
    }),
  floorsAscended: (t) =>
    t('reports.custom.metrics.floorsAscended', {
      defaultValue: 'Floors climbed',
    }),
  readinessScore: (t) =>
    t('reports.custom.metrics.readinessScore', {
      defaultValue: 'Training readiness',
    }),
  chronicTrainingLoad: (t) =>
    t('reports.custom.metrics.chronicTrainingLoad', {
      defaultValue: 'Fitness (CTL)',
    }),
  acuteTrainingLoad: (t) =>
    t('reports.custom.metrics.acuteTrainingLoad', {
      defaultValue: 'Fatigue (ATL)',
    }),
  acwrRatio: (t) =>
    t('reports.custom.metrics.acwrRatio', {
      defaultValue: 'Acute:chronic workload ratio',
    }),
  exerciseCalories: (t) =>
    t('reports.custom.metrics.exerciseCalories', {
      defaultValue: 'Exercise calories burned',
    }),
  exerciseDistance: (t) =>
    t('reports.custom.metrics.exerciseDistance', {
      defaultValue: 'Exercise distance',
    }),
  workoutCount: (t) =>
    t('reports.custom.metrics.workoutCount', {
      defaultValue: 'Workouts',
    }),
  elevationGain: (t) =>
    t('reports.custom.metrics.elevationGain', {
      defaultValue: 'Elevation gain',
    }),
  respirationRate: (t) =>
    t('reports.custom.metrics.respirationRate', {
      defaultValue: 'Respiration rate',
    }),
  deepSleepMinutes: (t) =>
    t('sleepSummary.deepSleep', {
      defaultValue: 'Deep Sleep',
    }),
  remSleepMinutes: (t) =>
    t('sleepSummary.remSleep', {
      defaultValue: 'REM Sleep',
    }),
  lightSleepMinutes: (t) =>
    t('sleepSummary.lightSleep', {
      defaultValue: 'Light Sleep',
    }),
  awakeSleepMinutes: (t) =>
    t('reports.custom.metrics.awakeSleepMinutes', {
      defaultValue: 'Awake during sleep',
    }),
  sleepEfficiency: (t) =>
    t('reports.custom.metrics.sleepEfficiency', {
      defaultValue: 'Sleep efficiency',
    }),
  sleepStress: (t) =>
    t('reports.custom.metrics.sleepStress', {
      defaultValue: 'Sleep stress',
    }),
  awakeCount: (t) =>
    t('reports.custom.metrics.awakeCount', {
      defaultValue: 'Awake count',
    }),
  restlessMoments: (t) =>
    t('sleepSummary.restlessMoments', {
      defaultValue: 'Restless Moments',
    }),
  spo2: (t) =>
    t('reports.custom.metrics.spo2', {
      defaultValue: 'Overnight SpO2',
    }),
  lowestSpo2: (t) =>
    t('reports.custom.metrics.lowestSpo2', {
      defaultValue: 'Lowest SpO2',
    }),
  medicationDoses: (t) =>
    t('reports.custom.metrics.medicationDoses', {
      defaultValue: 'Medication doses taken',
    }),
  medicationAdherence: (t) =>
    t('reports.custom.metrics.medicationAdherence', {
      defaultValue: 'Medication adherence',
    }),
  glp1DoseMg: (t) =>
    t('reports.custom.metrics.glp1DoseMg', {
      defaultValue: 'GLP-1 / injection dose',
    }),
  symptomSeverity: (t) =>
    t('reports.custom.metrics.symptomSeverity', {
      defaultValue: 'Symptom severity',
    }),
  peakSymptomSeverity: (t) =>
    t('reports.custom.metrics.peakSymptomSeverity', {
      defaultValue: 'Peak symptom severity',
    }),
  symptomCount: (t) =>
    t('reports.custom.metrics.symptomCount', {
      defaultValue: 'Symptom episodes',
    }),
  oralCareSessions: (t) =>
    t('reports.custom.metrics.oralCareSessions', {
      defaultValue: 'Oral care sessions',
    }),
  brushingMinutes: (t) =>
    t('reports.custom.metrics.brushingMinutes', {
      defaultValue: 'Brushing duration',
    }),
};

export function customMetricLabel(
  key: CustomReportMetricKey,
  t: Translator
): string {
  if (isCustomReportExtraMetric(key)) return EXTRA_METRIC_LABELS[key](t);
  return COMPARE_METRIC_LABELS[key](t);
}

export function customMetricGroup(key: CustomReportMetricKey): MetricGroup {
  return isCompareKey(key)
    ? COMPARE_METRICS[key].group
    : isCustomReportExtraMetric(key)
      ? CUSTOM_REPORT_EXTRA_METRICS[key].group
      : 'body';
}

export function customGroupLabel(group: MetricGroup, t: Translator): string {
  return COMPARE_GROUP_LABELS[group](t);
}

export interface MetricOptionGroup<
  Key extends CustomReportSourceKey = CustomReportMetricKey,
> {
  /** `custom` is the person's own measurement categories. */
  group: MetricGroup | 'custom';
  label: string;
  metrics: {
    key: Key;
    label: string;
    /** What a formula calls it; one of the person's own is only named through its series. */
    formulaName?: string;
  }[];
}

/**
 * The metrics a person can pick, grouped, leaving out those of an optional feature that
 * is off for them. `alwaysInclude` keeps one an existing series already uses, so editing
 * a report never silently drops a metric.
 */
export function metricOptionGroups(
  t: Translator,
  isShown: (feature: FeatureKey) => boolean,
  alwaysInclude: readonly CustomReportMetricKey[] = []
): MetricOptionGroup[] {
  const groups = new Map<MetricGroup, MetricOptionGroup>();
  for (const key of CUSTOM_REPORT_METRIC_KEYS) {
    const shown =
      alwaysInclude.includes(key) ||
      (isCompareKey(key)
        ? isCompareMetricShown(key, isShown)
        : isCustomReportExtraMetric(key)
          ? isCustomReportMetricShown(key, isShown)
          : true);
    if (!shown) continue;
    const group = customMetricGroup(key);
    const entry = groups.get(group) ?? {
      group,
      label: customGroupLabel(group, t),
      metrics: [],
    };
    entry.metrics.push({
      key,
      label: customMetricLabel(key, t),
      formulaName: customReportFormulaName(key),
    });
    groups.set(group, entry);
  }
  return [...groups.values()];
}

/** A series id from a metric key, the same name a formula uses for that metric. */
export const seriesIdFromMetric = customReportFormulaName;

/** The unit text of each series by id, empty for a formula. */
export function customReportUnitsById(
  config: Pick<CustomReportConfig, 'series' | 'bucket'>,
  units: CustomReportDisplayUnits,
  categories: Readonly<Record<string, CustomReportCategoryData>> | undefined,
  t: TFunction
): Record<string, string> {
  return Object.fromEntries(
    config.series.map((series) => {
      const unit = customReportSeriesUnit(
        series,
        units,
        config.bucket,
        categories
      );
      if (series.source.kind === 'category')
        return [series.id, unit && healthMetricUnitLabel(unit, t)];
      // The one unit that is a word rather than a symbol, so it is translated here.
      return [
        series.id,
        unit === 'days' ? t('reports.custom.daysUnit', 'days') : unit,
      ];
    })
  );
}
