import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  buildCustomReportRows,
  customReportMetricsUsed,
  customReportUnitLabel,
  daysBetween,
  EXPENDITURE_RANGE_MAX_DAYS,
  type CustomReportResponse,
} from '@workspace/shared';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useCustomReportData } from '@/hooks/Reports/useCustomReports';
import { CustomReportChart } from './CustomReportChart';
import { seriesColor } from './customReportPalette';

interface CustomReportWidgetProps {
  report: CustomReportResponse;
  startDate: string;
  endDate: string;
}

/**
 * Compact view of a saved custom report for embedding inside other Report tabs'
 * WidgetGrid layouts (Nutrition, Measurements) without duplicating the full-tab controls.
 */
export function CustomReportWidget({
  report,
  startDate,
  endDate,
}: CustomReportWidgetProps) {
  const { t } = useTranslation();
  const { energyUnit, weightUnit, firstDayOfWeek } = usePreferences();
  const { config } = report;

  const metrics = React.useMemo(
    () => customReportMetricsUsed(config),
    [config]
  );

  const rangeTooLong =
    daysBetween(startDate, endDate) + 1 > EXPENDITURE_RANGE_MAX_DAYS;
  const { data, isLoading, isError } = useCustomReportData(
    metrics,
    startDate,
    endDate,
    !rangeTooLong
  );

  const units = React.useMemo(
    () => ({
      energyUnit,
      weightUnit: weightUnit === 'kg' ? ('kg' as const) : ('lbs' as const),
    }),
    [energyUnit, weightUnit]
  );

  const rows = React.useMemo(
    () =>
      data
        ? buildCustomReportRows(config, data.metrics, {
            firstDayOfWeek,
            units,
          })
        : [],
    [data, config, firstDayOfWeek, units]
  );

  const unitById = React.useMemo(() => {
    const out: Record<string, string> = {};
    for (const series of config.series) {
      if (series.source.kind !== 'metric') {
        out[series.id] = '';
        continue;
      }
      const unit = customReportUnitLabel(
        series.source.metric,
        units,
        config.bucket
      );
      out[series.id] =
        unit === 'days' ? t('reports.custom.daysUnit', 'days') : unit;
    }
    return out;
  }, [config.series, config.bucket, units, t]);

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{report.name}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {rangeTooLong ? (
          <p className="text-sm text-muted-foreground">
            {t('reports.custom.rangeTooLong', {
              defaultValue:
                'This range is longer than {{days}} days. Pick a shorter one to see the report.',
              days: EXPENDITURE_RANGE_MAX_DAYS,
            })}
          </p>
        ) : isLoading ? (
          <div className="flex h-64 items-center justify-center text-sm text-muted-foreground">
            {t('common.loading', 'Loading...')}
          </div>
        ) : isError ? (
          <p className="text-sm text-muted-foreground">
            {t(
              'reports.custom.loadDataFailed',
              "Couldn't load the data for this report."
            )}
          </p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t(
              'reports.custom.noData',
              'Nothing to show for these metrics in this date range.'
            )}
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              {config.series.map((series) => (
                <span key={series.id} className="flex items-center gap-1.5">
                  <span
                    className="inline-block h-2 w-2 rounded-full"
                    style={{ backgroundColor: seriesColor(series.color) }}
                  />
                  {series.label}
                  {unitById[series.id] ? ` (${unitById[series.id]})` : ''}
                  {series.axis === 'right' && (
                    <span className="opacity-70">
                      {t('reports.custom.rightAxisTag', '· right scale')}
                    </span>
                  )}
                </span>
              ))}
            </div>
            <CustomReportChart
              config={config}
              rows={rows}
              unitById={unitById}
            />
          </>
        )}
      </CardContent>
    </Card>
  );
}
