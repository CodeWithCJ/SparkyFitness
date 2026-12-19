import {
  COMPARE_METRICS,
  CUSTOM_REPORT_EXTRA_METRICS,
  CUSTOM_REPORT_METRIC_KEYS,
  isCompareMetricShown,
  isCustomReportExtraMetric,
  isCustomReportMetricShown,
  type CompareMetricDef,
  type CompareMetricKey,
  type CustomReportExtraMetricKey,
  type CustomReportMetricKey,
  type FeatureKey,
} from '@workspace/shared';
import type { PickerSection } from '../components/BottomSheetPicker';
import { COMPARE_GROUP_LABELS, COMPARE_METRIC_LABELS } from './compareMetrics';
import type { Translator } from './reports';

// A report plots the metrics Compare knows, named the same way, plus some of its own.

type MetricGroup = CompareMetricDef['group'];

const GROUP_ORDER: readonly MetricGroup[] = [
  'feelings',
  'sleep',
  'meditation',
  'food',
  'training',
  'body',
];

const EXTRA_METRIC_LABELS: Record<
  CustomReportExtraMetricKey,
  (t: Translator) => string
> = {
  expenditure: (t) =>
    t('customReports.metrics.expenditure', {
      defaultValue: 'Estimated expenditure',
    }),
  weight: (t) => t('customReports.metrics.weight', { defaultValue: 'Weight' }),
  fiber: (t) => t('customReports.metrics.fiber', { defaultValue: 'Fibre' }),
  sugars: (t) => t('customReports.metrics.sugars', { defaultValue: 'Sugars' }),
  sodium: (t) => t('customReports.metrics.sodium', { defaultValue: 'Sodium' }),
  saturatedFat: (t) =>
    t('customReports.metrics.saturatedFat', { defaultValue: 'Saturated fat' }),
  polyunsaturatedFat: (t) =>
    t('customReports.metrics.polyunsaturatedFat', {
      defaultValue: 'Polyunsaturated Fat',
    }),
  monounsaturatedFat: (t) =>
    t('customReports.metrics.monounsaturatedFat', {
      defaultValue: 'Monounsaturated Fat',
    }),
  transFat: (t) =>
    t('customReports.metrics.transFat', { defaultValue: 'Trans Fat' }),
  cholesterol: (t) =>
    t('customReports.metrics.cholesterol', { defaultValue: 'Cholesterol' }),
  potassium: (t) =>
    t('customReports.metrics.potassium', { defaultValue: 'Potassium' }),
  calcium: (t) =>
    t('customReports.metrics.calcium', { defaultValue: 'Calcium' }),
  iron: (t) => t('customReports.metrics.iron', { defaultValue: 'Iron' }),
  vitaminA: (t) =>
    t('customReports.metrics.vitaminA', { defaultValue: 'Vitamin A' }),
  vitaminC: (t) =>
    t('customReports.metrics.vitaminC', { defaultValue: 'Vitamin C' }),
  water: (t) =>
    t('customReports.metrics.water', { defaultValue: 'Water drunk' }),
  bodyFat: (t) =>
    t('customReports.metrics.bodyFat', { defaultValue: 'Body fat' }),
  waist: (t) => t('customReports.metrics.waist', { defaultValue: 'Waist' }),
  neck: (t) => t('customReports.metrics.neck', { defaultValue: 'Neck' }),
  hips: (t) => t('customReports.metrics.hips', { defaultValue: 'Hips' }),
  muscleMass: (t) =>
    t('customReports.metrics.muscleMass', { defaultValue: 'Muscle Mass' }),
  boneMass: (t) =>
    t('customReports.metrics.boneMass', { defaultValue: 'Bone Mass' }),
  bodyWater: (t) =>
    t('customReports.metrics.bodyWater', { defaultValue: 'Body water' }),
  bmr: (t) => t('customReports.metrics.bmr', { defaultValue: 'BMR' }),
  systolic: (t) =>
    t('customReports.metrics.systolic', {
      defaultValue: 'Blood pressure (top number)',
    }),
  diastolic: (t) =>
    t('customReports.metrics.diastolic', {
      defaultValue: 'Blood pressure (bottom number)',
    }),
  bloodGlucose: (t) =>
    t('customReports.metrics.bloodGlucose', { defaultValue: 'Blood glucose' }),
  bodyTemperature: (t) =>
    t('customReports.metrics.bodyTemperature', {
      defaultValue: 'Body temperature',
    }),
  fastingHours: (t) =>
    t('customReports.metrics.fastingHours', {
      defaultValue: 'Fasting duration',
    }),
  stressLevel: (t) =>
    t('customReports.metrics.stressLevel', { defaultValue: 'Stress Level' }),
  maxStressLevel: (t) =>
    t('customReports.metrics.maxStressLevel', {
      defaultValue: 'Peak stress level',
    }),
  bodyBatteryMax: (t) =>
    t('customReports.metrics.bodyBatteryMax', {
      defaultValue: 'Body battery (peak)',
    }),
  bodyBatteryMin: (t) =>
    t('customReports.metrics.bodyBatteryMin', {
      defaultValue: 'Body battery (lowest)',
    }),
  bodyBatteryCharged: (t) =>
    t('customReports.metrics.bodyBatteryCharged', {
      defaultValue: 'Body battery charged',
    }),
  bodyBatteryDrained: (t) =>
    t('customReports.metrics.bodyBatteryDrained', {
      defaultValue: 'Body battery drained',
    }),
  floorsAscended: (t) =>
    t('customReports.metrics.floorsAscended', {
      defaultValue: 'Floors climbed',
    }),
  readinessScore: (t) =>
    t('customReports.metrics.readinessScore', {
      defaultValue: 'Training readiness',
    }),
  chronicTrainingLoad: (t) =>
    t('customReports.metrics.chronicTrainingLoad', {
      defaultValue: 'Fitness (CTL)',
    }),
  acuteTrainingLoad: (t) =>
    t('customReports.metrics.acuteTrainingLoad', {
      defaultValue: 'Fatigue (ATL)',
    }),
  acwrRatio: (t) =>
    t('customReports.metrics.acwrRatio', {
      defaultValue: 'Acute:chronic workload ratio',
    }),
  exerciseCalories: (t) =>
    t('customReports.metrics.exerciseCalories', {
      defaultValue: 'Exercise calories burned',
    }),
  exerciseDistance: (t) =>
    t('customReports.metrics.exerciseDistance', {
      defaultValue: 'Exercise distance',
    }),
  workoutCount: (t) =>
    t('customReports.metrics.workoutCount', { defaultValue: 'Workouts' }),
  elevationGain: (t) =>
    t('customReports.metrics.elevationGain', {
      defaultValue: 'Elevation gain',
    }),
  respirationRate: (t) =>
    t('customReports.metrics.respirationRate', {
      defaultValue: 'Respiration rate',
    }),
  deepSleepMinutes: (t) =>
    t('customReports.metrics.deepSleepMinutes', { defaultValue: 'Deep Sleep' }),
  remSleepMinutes: (t) =>
    t('customReports.metrics.remSleepMinutes', { defaultValue: 'REM Sleep' }),
  lightSleepMinutes: (t) =>
    t('customReports.metrics.lightSleepMinutes', {
      defaultValue: 'Light Sleep',
    }),
  awakeSleepMinutes: (t) =>
    t('customReports.metrics.awakeSleepMinutes', {
      defaultValue: 'Awake during sleep',
    }),
  sleepEfficiency: (t) =>
    t('customReports.metrics.sleepEfficiency', {
      defaultValue: 'Sleep efficiency',
    }),
  sleepStress: (t) =>
    t('customReports.metrics.sleepStress', { defaultValue: 'Sleep stress' }),
  awakeCount: (t) =>
    t('customReports.metrics.awakeCount', { defaultValue: 'Awake count' }),
  restlessMoments: (t) =>
    t('customReports.metrics.restlessMoments', {
      defaultValue: 'Restless Moments',
    }),
  spo2: (t) =>
    t('customReports.metrics.spo2', { defaultValue: 'Overnight SpO2' }),
  lowestSpo2: (t) =>
    t('customReports.metrics.lowestSpo2', { defaultValue: 'Lowest SpO2' }),
  medicationDoses: (t) =>
    t('customReports.metrics.medicationDoses', {
      defaultValue: 'Medication doses taken',
    }),
  medicationAdherence: (t) =>
    t('customReports.metrics.medicationAdherence', {
      defaultValue: 'Medication adherence',
    }),
  glp1DoseMg: (t) =>
    t('customReports.metrics.glp1DoseMg', {
      defaultValue: 'GLP-1 / injection dose',
    }),
  symptomSeverity: (t) =>
    t('customReports.metrics.symptomSeverity', {
      defaultValue: 'Symptom severity',
    }),
  peakSymptomSeverity: (t) =>
    t('customReports.metrics.peakSymptomSeverity', {
      defaultValue: 'Peak symptom severity',
    }),
  symptomCount: (t) =>
    t('customReports.metrics.symptomCount', {
      defaultValue: 'Symptom episodes',
    }),
  oralCareSessions: (t) =>
    t('customReports.metrics.oralCareSessions', {
      defaultValue: 'Oral care sessions',
    }),
  brushingMinutes: (t) =>
    t('customReports.metrics.brushingMinutes', {
      defaultValue: 'Brushing duration',
    }),
};

function isCompareKey(key: CustomReportMetricKey): key is CompareMetricKey {
  return key in COMPARE_METRICS;
}

export function customMetricLabel(
  key: CustomReportMetricKey,
  t: Translator
): string {
  if (isCustomReportExtraMetric(key)) return EXTRA_METRIC_LABELS[key](t);
  return COMPARE_METRIC_LABELS[key](t);
}

function customMetricGroup(key: CustomReportMetricKey): MetricGroup {
  if (isCompareKey(key)) return COMPARE_METRICS[key].group;
  if (isCustomReportExtraMetric(key)) {
    return CUSTOM_REPORT_EXTRA_METRICS[key].group;
  }
  return 'body';
}

/**
 * The metric picker's sections, leaving out the metrics of an optional feature that is
 * off. `alwaysInclude` keeps a metric an existing series already uses, so editing a
 * report never silently drops one.
 */
export function customMetricSections(
  t: Translator,
  isShown: (feature: FeatureKey) => boolean,
  alwaysInclude: readonly CustomReportMetricKey[] = []
): PickerSection<CustomReportMetricKey>[] {
  return GROUP_ORDER.map((group) => ({
    title: COMPARE_GROUP_LABELS[group](t),
    options: CUSTOM_REPORT_METRIC_KEYS.filter((key) => {
      if (customMetricGroup(key) !== group) return false;
      if (alwaysInclude.includes(key)) return true;
      if (isCompareKey(key)) return isCompareMetricShown(key, isShown);
      if (isCustomReportExtraMetric(key)) {
        return isCustomReportMetricShown(key, isShown);
      }
      return true;
    }).map((key) => ({ label: customMetricLabel(key, t), value: key })),
  })).filter((section) => section.options.length > 0);
}
