import type { TFunction } from 'i18next';
import {
  customReportUnitLabel,
  type CustomReportConfig,
  type CustomReportDisplayUnits,
} from '@workspace/shared';

/** Units that are words the app owns, so they follow the app's language. */
const WORD_UNITS = new Set([
  'days',
  'sessions',
  'workouts',
  'episodes',
  'doses',
  'floors',
  'points',
  'count',
  'score',
  'severity',
  'ratio',
]);

/**
 * The unit text of each series by id as shown. A formula mixes metrics, so it has none,
 * the same as on the web.
 */
export function customReportUnitsById(
  config: Pick<CustomReportConfig, 'bucket' | 'series'>,
  units: CustomReportDisplayUnits,
  t?: TFunction
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const series of config.series) {
    const label =
      series.source.kind === 'metric'
        ? customReportUnitLabel(series.source.metric, units, config.bucket)
        : '';
    out[series.id] =
      t && WORD_UNITS.has(label)
        ? t(`customReports.units.${label}`, { defaultValue: label })
        : label;
  }
  return out;
}
