import type { FeatureKey } from '@workspace/shared';
import type { RootStackParamList } from '../types/navigation';

/**
 * Every graph the Health Trends pager can show, in factory-default order.
 *
 * This is the single place a new graph is registered. Adding a key here makes it appear
 * — at the end of the list — for existing users too, because a saved order is reconciled
 * against this array rather than replacing it (see `resolveHealthTrendOrder`).
 *
 * The first three keys deliberately match the order the pager shipped with, so a user who
 * never opens the settings screen sees exactly what they saw before.
 */
export const HEALTH_TREND_KEYS = [
  'steps',
  'weight',
  'sleep',
  'hydration',
  'calories',
  'heartRate',
  'vo2max',
  'mood',
  'bloodPressure',
  'expenditure',
] as const;

export type HealthTrendKey = (typeof HEALTH_TREND_KEYS)[number];

type Translator = (key: string, options: { defaultValue: string }) => string;

/**
 * A graph's display name, shared with its chart card title.
 *
 * Resolvers rather than key strings because the i18n audit rejects a dynamic `t()` key;
 * the literal key has to appear at the call site. Typed as a total record so registering
 * a graph without naming it is a compile error.
 */
export const HEALTH_TREND_LABELS: Record<
  HealthTrendKey,
  (t: Translator) => string
> = {
  steps: (t) => t('charts.steps.title', { defaultValue: 'Steps' }),
  weight: (t) => t('charts.weight.title', { defaultValue: 'Weight' }),
  sleep: (t) => t('charts.sleep.title', { defaultValue: 'Sleep' }),
  hydration: (t) => t('charts.hydration.title', { defaultValue: 'Hydration' }),
  calories: (t) => t('charts.calories.title', { defaultValue: 'Calories' }),
  heartRate: (t) =>
    t('charts.heartRate.title', { defaultValue: 'Resting Heart Rate' }),
  vo2max: (t) => t('charts.vo2max.title', { defaultValue: 'VO2 max' }),
  mood: (t) => t('charts.mood.title', { defaultValue: 'Mood' }),
  bloodPressure: (t) =>
    t('charts.bloodPressure.title', { defaultValue: 'Blood pressure' }),
  expenditure: (t) =>
    t('charts.expenditure.title', { defaultValue: 'Expenditure' }),
};

/**
 * The optional feature a graph belongs to, for the graphs that have one. While that
 * feature is off in Settings → Features the graph leaves the pager and the settings
 * list; its place and switch are kept for when the feature comes back.
 */
export const HEALTH_TREND_FEATURES: Partial<
  Record<HealthTrendKey, FeatureKey>
> = {
  bloodPressure: 'bloodPressure',
};

/**
 * The Reports screen a graph's "view more" link opens, for the graphs that have a
 * dedicated Reports screen. A key absent here (vo2max has no Reports entry) falls back
 * to the Reports hub.
 */
export const HEALTH_TREND_REPORT_LINKS: Partial<
  Record<HealthTrendKey, keyof RootStackParamList>
> = {
  steps: 'MeasurementsReport',
  weight: 'MeasurementsReport',
  expenditure: 'MeasurementsReport',
  sleep: 'SleepAnalytics',
  hydration: 'HydrationReport',
  calories: 'NutritionReport',
  heartRate: 'HeartRateReport',
  mood: 'MoodReport',
  bloodPressure: 'BloodPressure',
};
