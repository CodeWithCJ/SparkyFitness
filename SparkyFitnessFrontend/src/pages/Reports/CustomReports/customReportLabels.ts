import {
  COMPARE_METRICS,
  CUSTOM_REPORT_EXTRA_METRICS,
  CUSTOM_REPORT_METRIC_KEYS,
  isCustomReportExtraMetric,
  isCompareMetricShown,
  type CompareMetricDef,
  type CompareMetricKey,
  type CustomReportExtraMetricKey,
  type CustomReportMetricKey,
  type FeatureKey,
} from '@workspace/shared';
import type { Translator } from '@/pages/Reports/Compare/compareCopy';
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
  cholesterol: (t) =>
    t('reports.custom.metrics.cholesterol', { defaultValue: 'Cholesterol' }),
  potassium: (t) =>
    t('reports.custom.metrics.potassium', { defaultValue: 'Potassium' }),
  calcium: (t) =>
    t('reports.custom.metrics.calcium', { defaultValue: 'Calcium' }),
  iron: (t) => t('reports.custom.metrics.iron', { defaultValue: 'Iron' }),
  water: (t) =>
    t('reports.custom.metrics.water', { defaultValue: 'Water drunk' }),
  bodyFat: (t) =>
    t('reports.custom.metrics.bodyFat', { defaultValue: 'Body fat' }),
  waist: (t) => t('reports.custom.metrics.waist', { defaultValue: 'Waist' }),
  systolic: (t) =>
    t('reports.custom.metrics.systolic', {
      defaultValue: 'Blood pressure (top number)',
    }),
  diastolic: (t) =>
    t('reports.custom.metrics.diastolic', {
      defaultValue: 'Blood pressure (bottom number)',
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

export interface MetricOptionGroup {
  group: MetricGroup;
  label: string;
  metrics: { key: CustomReportMetricKey; label: string }[];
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
      !isCompareKey(key) ||
      isCompareMetricShown(key, isShown) ||
      alwaysInclude.includes(key);
    if (!shown) continue;
    const group = customMetricGroup(key);
    const entry = groups.get(group) ?? {
      group,
      label: customGroupLabel(group, t),
      metrics: [],
    };
    entry.metrics.push({ key, label: customMetricLabel(key, t) });
    groups.set(group, entry);
  }
  return [...groups.values()];
}

/** A series id from a metric key: `restingHeartRate` becomes `resting_heart_rate`. */
export function seriesIdFromMetric(key: CustomReportMetricKey): string {
  return key.replace(/([A-Z])/g, '_$1').toLowerCase();
}
