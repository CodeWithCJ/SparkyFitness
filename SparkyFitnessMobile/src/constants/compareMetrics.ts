import {
  COMPARE_METRIC_KEYS,
  COMPARE_METRICS,
  type CompareMetricDef,
  type CompareMetricKey,
  type CompareMode,
  type FeatureKey,
  isCompareMetricShown,
  offeredInMode,
} from '@workspace/shared';
import type { PickerSection } from '../components/BottomSheetPicker';
import type { Translator } from './reports';

export const COMPARE_GROUP_LABELS: Record<
  CompareMetricDef['group'],
  (t: Translator) => string
> = {
  feelings: (t) =>
    t('compareReport.groups.feelings', { defaultValue: 'How you felt' }),
  sleep: (t) => t('compareReport.groups.sleep', { defaultValue: 'Sleep' }),
  meditation: (t) =>
    t('compareReport.groups.meditation', { defaultValue: 'Meditation' }),
  food: (t) => t('compareReport.groups.food', { defaultValue: 'Food' }),
  training: (t) =>
    t('compareReport.groups.training', { defaultValue: 'Training' }),
  bowel: (t) => t('compareReport.groups.bowel', { defaultValue: 'Bowel' }),
  bloodPressure: (t) =>
    t('compareReport.groups.bloodPressure', {
      defaultValue: 'Blood pressure',
    }),
  body: (t) => t('compareReport.groups.body', { defaultValue: 'Body' }),
};

const GROUP_ORDER: readonly CompareMetricDef['group'][] = [
  'feelings',
  'sleep',
  'meditation',
  'food',
  'training',
  'bloodPressure',
  'bowel',
  'body',
];

export const COMPARE_METRIC_LABELS: Record<
  CompareMetricKey,
  (t: Translator) => string
> = {
  mood: (t) => t('compareReport.metrics.mood', { defaultValue: 'Mood' }),
  energy: (t) => t('compareReport.metrics.energy', { defaultValue: 'Energy' }),
  focus: (t) => t('compareReport.metrics.focus', { defaultValue: 'Focus' }),
  timeAsleep: (t) =>
    t('compareReport.metrics.timeAsleep', { defaultValue: 'Time asleep' }),
  sleepScore: (t) =>
    t('compareReport.metrics.sleepScore', { defaultValue: 'Sleep score' }),
  overnightHrv: (t) =>
    t('compareReport.metrics.overnightHrv', { defaultValue: 'Overnight HRV' }),
  restingHeartRate: (t) =>
    t('compareReport.metrics.restingHeartRate', {
      defaultValue: 'Resting heart rate',
    }),
  bedtime: (t) =>
    t('compareReport.metrics.bedtime', { defaultValue: 'Bedtime' }),
  bedtimeConsistency: (t) =>
    t('compareReport.metrics.bedtimeConsistency', {
      defaultValue: 'Bedtime consistency',
    }),
  meditationMinutes: (t) =>
    t('compareReport.metrics.meditationMinutes', {
      defaultValue: 'Meditation minutes',
    }),
  meditationSessions7d: (t) =>
    t('compareReport.metrics.meditationSessions7d', {
      defaultValue: 'Meditation sessions (7 days)',
    }),
  meditated: (t) =>
    t('compareReport.metrics.meditated', { defaultValue: 'Meditated' }),
  calories: (t) =>
    t('compareReport.metrics.calories', { defaultValue: 'Calories' }),
  protein: (t) =>
    t('compareReport.metrics.protein', { defaultValue: 'Protein' }),
  carbs: (t) => t('compareReport.metrics.carbs', { defaultValue: 'Carbs' }),
  fat: (t) => t('compareReport.metrics.fat', { defaultValue: 'Fat' }),
  caffeine: (t) =>
    t('compareReport.metrics.caffeine', { defaultValue: 'Caffeine' }),
  alcohol: (t) =>
    t('compareReport.metrics.alcohol', { defaultValue: 'Alcohol' }),
  workoutMinutes: (t) =>
    t('compareReport.metrics.workoutMinutes', {
      defaultValue: 'Workout minutes',
    }),
  cardioMinutes: (t) =>
    t('compareReport.metrics.cardioMinutes', {
      defaultValue: 'Cardio minutes',
    }),
  strengthVolume: (t) =>
    t('compareReport.metrics.strengthVolume', {
      defaultValue: 'Strength volume',
    }),
  trainingLoad: (t) =>
    t('compareReport.metrics.trainingLoad', { defaultValue: 'Training load' }),
  systolic: (t) =>
    t('customReports.metrics.systolic', {
      defaultValue: 'Blood pressure (top number)',
    }),
  diastolic: (t) =>
    t('customReports.metrics.diastolic', {
      defaultValue: 'Blood pressure (bottom number)',
    }),
  bowelMovements: (t) =>
    t('compareReport.metrics.bowelMovements', {
      defaultValue: 'Bowel movements',
    }),
  bristolAverage: (t) =>
    t('compareReport.metrics.bristolAverage', {
      defaultValue: 'Average Bristol type',
    }),
  cuffPulse: (t) =>
    t('customReports.metrics.cuffPulse', {
      defaultValue: 'Pulse (blood pressure cuff)',
    }),
  weightTrend: (t) =>
    t('compareReport.metrics.weightTrend', { defaultValue: 'Weight trend' }),
  steps: (t) => t('compareReport.metrics.steps', { defaultValue: 'Steps' }),
  vo2Max: (t) => t('compareReport.metrics.vo2Max', { defaultValue: 'VO2 max' }),
};

/** The metric picker's sections. `isShown` is the app's feature switch check:
 * the metrics of a feature turned off (meditation while mindfulness is off)
 * are left out. */
export function compareMetricSections(
  t: Translator,
  mode: CompareMode,
  isShown: (feature: FeatureKey) => boolean,
  exclude?: CompareMetricKey
): PickerSection<CompareMetricKey>[] {
  return GROUP_ORDER.map((group) => ({
    title: COMPARE_GROUP_LABELS[group](t),
    options: COMPARE_METRIC_KEYS.filter((key) => {
      return (
        COMPARE_METRICS[key].group === group &&
        key !== exclude &&
        offeredInMode(key, mode) &&
        isCompareMetricShown(key, isShown)
      );
    }).map((key) => ({ label: COMPARE_METRIC_LABELS[key](t), value: key })),
  })).filter((section) => section.options.length > 0);
}
