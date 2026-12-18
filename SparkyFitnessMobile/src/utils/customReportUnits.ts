import type { TFunction } from 'i18next';
import {
  customReportUnitLabel,
  type CustomReportConfig,
  type CustomReportDisplayUnits,
} from '@workspace/shared';

/** Units that are words the app owns, so they follow the app's language. */
function translatedUnit(t: TFunction, label: string): string {
  switch (label) {
    case 'days':
      return t('customReports.units.days', { defaultValue: 'days' });
    case 'sessions':
      return t('customReports.units.sessions', { defaultValue: 'sessions' });
    case 'workouts':
      return t('customReports.units.workouts', { defaultValue: 'workouts' });
    case 'episodes':
      return t('customReports.units.episodes', { defaultValue: 'episodes' });
    case 'doses':
      return t('customReports.units.doses', { defaultValue: 'doses' });
    case 'floors':
      return t('customReports.units.floors', { defaultValue: 'floors' });
    case 'points':
      return t('customReports.units.points', { defaultValue: 'points' });
    case 'count':
      return t('customReports.units.count', { defaultValue: 'count' });
    case 'score':
      return t('customReports.units.score', { defaultValue: 'score' });
    case 'severity':
      return t('customReports.units.severity', { defaultValue: 'severity' });
    case 'ratio':
      return t('customReports.units.ratio', { defaultValue: 'ratio' });
    default:
      return label;
  }
}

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
    out[series.id] = t ? translatedUnit(t, label) : label;
  }
  return out;
}
